import { SuiClient, getFullnodeUrl } from "@mysten/sui.js/client";
import { TransactionBlock } from "@mysten/sui.js/transactions";
import { Ed25519Keypair } from "@mysten/sui.js/keypairs/ed25519";
import { fromB64 } from "@mysten/sui.js/utils";
import * as fs from "fs";
import * as path from "path";
import os from "os";
import yaml from "js-yaml";

// Configuration
const NETWORK = "localnet";
const RPC_URL = getFullnodeUrl(NETWORK);

// Contract addresses - deployed contract details
const PACKAGE_ID =
  "0x9a1ff4c5b4fd320f763a25d793cd1f747d7a0aa6351d0e79f73642db99711bfb";
const USDC_TYPE = `${PACKAGE_ID}::usdc::USDC`;
const MYTOKEN_TYPE = `${PACKAGE_ID}::mytoken::MYTOKEN`;

// Treasury Cap Object IDs
const USDC_TREASURY_CAP =
  "0xddb61766ed514cb1a216c263b46e538c0ae87e5361f2775d75c2773e2226aae4";
const MYTOKEN_TREASURY_CAP =
  "0x903785e8280b3b81fa1da0c1ffbc6202bc84159858fffcff02df1c8266602495";

class SuiAMMClient {
  private client: SuiClient;
  private keypair: Ed25519Keypair;
  private address: string;

  constructor(keypairPath?: string) {
    this.client = new SuiClient({ url: RPC_URL });
    // Load existing keypair

    const keystorePath = path.join(
      os.homedir(),
      ".sui",
      "sui_config",
      "sui.keystore"
    );
    const clientPath = path.join(
      os.homedir(),
      ".sui",
      "sui_config",
      "client.yaml"
    );

    // Read client.yaml to get the active address
    const clientYaml = yaml.load(fs.readFileSync(clientPath, "utf8")) as any;
    const activeAddress = clientYaml.active_address;

    const keystoreData = fs.readFileSync(keystorePath, "utf8");
    const keys: string[] = JSON.parse(keystoreData);

    // Find the matching keypair
    let keypair: Ed25519Keypair | null = null;
    for (const key of keys) {
      const raw = fromB64(key);
      const secretKey = raw.slice(1); // remove the scheme flag byte
      const candidate = Ed25519Keypair.fromSecretKey(secretKey);

      if (candidate.getPublicKey().toSuiAddress() === activeAddress) {
        keypair = candidate;
        break;
      }
    }

    if (!keypair) {
      throw new Error(`Active address ${activeAddress} not found in keystore`);
    }

    this.keypair = keypair;

    this.address = this.keypair.getPublicKey().toSuiAddress();
    console.log(`Using address: ${this.address}`);
  }

  // Get gas coins for transactions
  async getGasCoins(amount: number = 1000000000) {
    const coins = await this.client.getCoins({
      owner: this.address,
      coinType: "0x2::sui::SUI",
    });

    if (coins.data.length === 0) {
      throw new Error("No SUI coins found for gas");
    }

    return coins.data[0];
  }

  // Mint USDC tokens
  async mintUSDC(amount: bigint, recipient?: string): Promise<string> {
    console.log(`Minting ${amount} USDC tokens...`);

    const tx = new TransactionBlock();
    const recipientAddress = recipient || this.address;

    tx.moveCall({
      target: `${PACKAGE_ID}::usdc::mint`,
      arguments: [
        tx.object(USDC_TREASURY_CAP),
        tx.pure(amount.toString()),
        tx.pure(recipientAddress),
      ],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
      },
    });

    console.log(`USDC mint transaction: ${result.digest}`);
    return result.digest;
  }

  // Mint MYTOKEN tokens
  async mintMYTOKEN(amount: bigint, recipient?: string): Promise<string> {
    console.log(`Minting ${amount} MYTOKEN tokens...`);

    const tx = new TransactionBlock();
    const recipientAddress = recipient || this.address;

    tx.moveCall({
      target: `${PACKAGE_ID}::mytoken::mint`,
      arguments: [
        tx.object(MYTOKEN_TREASURY_CAP),
        tx.pure(amount.toString()),
        tx.pure(recipientAddress),
      ],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
      },
    });

    console.log(`MYTOKEN mint transaction: ${result.digest}`);
    return result.digest;
  }

  // Create AMM pool
  async createPool(
    usdcAmount: bigint,
    mytokenAmount: bigint
  ): Promise<{ digest: string; poolId?: string }> {
    console.log(
      `Creating pool with ${usdcAmount} USDC and ${mytokenAmount} MYTOKEN...`
    );

    // Get USDC coins
    const usdcCoins = await this.client.getCoins({
      owner: this.address,
      coinType: USDC_TYPE,
    });

    // Get MYTOKEN coins
    const mytokenCoins = await this.client.getCoins({
      owner: this.address,
      coinType: MYTOKEN_TYPE,
    });

    if (usdcCoins.data.length === 0 || mytokenCoins.data.length === 0) {
      throw new Error("Insufficient coins for pool creation");
    }

    const tx = new TransactionBlock();

    // Split or use existing coins
    const usdcCoin = tx.splitCoins(tx.object(usdcCoins.data[0].coinObjectId), [
      tx.pure(usdcAmount.toString()),
    ]);
    const mytokenCoin = tx.splitCoins(
      tx.object(mytokenCoins.data[0].coinObjectId),
      [tx.pure(mytokenAmount.toString())]
    );

    tx.moveCall({
      target: `${PACKAGE_ID}::simple_amm::create_pool`,
      arguments: [usdcCoin, mytokenCoin],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
        showObjectChanges: true,
      },
    });

    console.log(`Pool creation transaction: ${result.digest}`);

    // Find the created pool object
    const poolObject = result.objectChanges?.find(
      (change) =>
        change.type === "created" &&
        change.objectType?.includes("simple_amm::Pool")
    );

    let poolId: string | undefined;
    if (poolObject && "objectId" in poolObject) {
      poolId = poolObject.objectId;
      console.log(`Pool created with ID: ${poolId}`);
    }

    return { digest: result.digest, poolId };
  }

  // Add liquidity to pool
  async addLiquidity(
    poolId: string,
    usdcAmount: bigint,
    mytokenAmount: bigint
  ): Promise<string> {
    console.log(
      `Adding liquidity: ${usdcAmount} USDC and ${mytokenAmount} MYTOKEN...`
    );

    // Get coins
    const usdcCoins = await this.client.getCoins({
      owner: this.address,
      coinType: USDC_TYPE,
    });

    const mytokenCoins = await this.client.getCoins({
      owner: this.address,
      coinType: MYTOKEN_TYPE,
    });

    const tx = new TransactionBlock();

    const usdcCoin = tx.splitCoins(tx.object(usdcCoins.data[0].coinObjectId), [
      tx.pure(usdcAmount.toString()),
    ]);
    const mytokenCoin = tx.splitCoins(
      tx.object(mytokenCoins.data[0].coinObjectId),
      [tx.pure(mytokenAmount.toString())]
    );

    tx.moveCall({
      target: `${PACKAGE_ID}::simple_amm::add_liquidity`,
      arguments: [tx.object(poolId), usdcCoin, mytokenCoin],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
      },
    });

    console.log(`Add liquidity transaction: ${result.digest}`);
    return result.digest;
  }

  // Swap USDC to MYTOKEN
  async swapUSDCToMYTOKEN(poolId: string, usdcAmount: bigint): Promise<string> {
    console.log(`Swapping ${usdcAmount} USDC to MYTOKEN...`);

    const usdcCoins = await this.client.getCoins({
      owner: this.address,
      coinType: USDC_TYPE,
    });

    const tx = new TransactionBlock();

    const usdcCoin = tx.splitCoins(tx.object(usdcCoins.data[0].coinObjectId), [
      tx.pure(usdcAmount.toString()),
    ]);

    tx.moveCall({
      target: `${PACKAGE_ID}::simple_amm::swap_usdc_to_mytoken`,
      arguments: [tx.object(poolId), usdcCoin],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
      },
    });

    console.log(`USDC to MYTOKEN swap transaction: ${result.digest}`);
    return result.digest;
  }

  // Swap MYTOKEN to USDC
  async swapMYTOKENToUSDC(
    poolId: string,
    mytokenAmount: bigint
  ): Promise<string> {
    console.log(`Swapping ${mytokenAmount} MYTOKEN to USDC...`);

    const mytokenCoins = await this.client.getCoins({
      owner: this.address,
      coinType: MYTOKEN_TYPE,
    });

    const tx = new TransactionBlock();

    const mytokenCoin = tx.splitCoins(
      tx.object(mytokenCoins.data[0].coinObjectId),
      [tx.pure(mytokenAmount.toString())]
    );

    tx.moveCall({
      target: `${PACKAGE_ID}::simple_amm::swap_mytoken_to_usdc`,
      arguments: [tx.object(poolId), mytokenCoin],
    });

    const result = await this.client.signAndExecuteTransactionBlock({
      signer: this.keypair,
      transactionBlock: tx,
      options: {
        showEffects: true,
        showEvents: true,
      },
    });

    console.log(`MYTOKEN to USDC swap transaction: ${result.digest}`);
    return result.digest;
  }

  // Get pool reserves
  async getPoolReserves(
    poolId: string
  ): Promise<{ usdcReserve: string; mytokenReserve: string }> {
    const result = await this.client.devInspectTransactionBlock({
      transactionBlock: (() => {
        const tx = new TransactionBlock();
        tx.moveCall({
          target: `${PACKAGE_ID}::simple_amm::get_reserves`,
          arguments: [tx.object(poolId)],
        });
        return tx;
      })(),
      sender: this.address,
    });

    if (result.results?.[0]?.returnValues) {
      const returnValues = result.results[0].returnValues;

      // Extract byte arrays from the structured return values
      const usdcReserveData = returnValues[0] as any;
      const mytokenReserveData = returnValues[1] as any;

      // The format is [[byteArray], 'u64'] - we need the first element of the first element
      const usdcBytes =
        Array.isArray(usdcReserveData) && Array.isArray(usdcReserveData[0])
          ? usdcReserveData[0]
          : usdcReserveData;
      const mytokenBytes =
        Array.isArray(mytokenReserveData) &&
        Array.isArray(mytokenReserveData[0])
          ? mytokenReserveData[0]
          : mytokenReserveData;

      // Convert byte array to number (little-endian)
      const bytesToNumber = (bytes: number[]): string => {
        let result = 0n;
        for (let i = 0; i < bytes.length; i++) {
          result += BigInt(bytes[i]) * 256n ** BigInt(i);
        }
        return result.toString();
      };

      const usdcValue = bytesToNumber(usdcBytes);
      const mytokenValue = bytesToNumber(mytokenBytes);

      console.log("Parsed values - USDC:", usdcValue, "MYTOKEN:", mytokenValue);

      return {
        usdcReserve: usdcValue,
        mytokenReserve: mytokenValue,
      };
    }

    throw new Error("Failed to get pool reserves");
  }

  // Calculate expected output amount
  async getAmountOut(
    amountIn: bigint,
    reserveIn: bigint,
    reserveOut: bigint
  ): Promise<string> {
    const result = await this.client.devInspectTransactionBlock({
      transactionBlock: (() => {
        const tx = new TransactionBlock();
        tx.moveCall({
          target: `${PACKAGE_ID}::simple_amm::get_amount_out`,
          arguments: [
            tx.pure(amountIn.toString()),
            tx.pure(reserveIn.toString()),
            tx.pure(reserveOut.toString()),
          ],
        });
        return tx;
      })(),
      sender: this.address,
    });

    if (result.results?.[0]?.returnValues) {
      const returnValueData = result.results[0].returnValues[0] as any;

      // Extract byte array from the structured return value
      const bytes =
        Array.isArray(returnValueData) && Array.isArray(returnValueData[0])
          ? returnValueData[0]
          : returnValueData;

      // Convert byte array to number (little-endian)
      const bytesToNumber = (bytes: number[]): string => {
        let result = 0n;
        for (let i = 0; i < bytes.length; i++) {
          result += BigInt(bytes[i]) * 256n ** BigInt(i);
        }
        return result.toString();
      };

      return bytesToNumber(bytes);
    }

    throw new Error("Failed to calculate amount out");
  }

  // Get account balance for a specific coin type
  async getBalance(coinType: string): Promise<string> {
    const balance = await this.client.getBalance({
      owner: this.address,
      coinType: coinType,
    });

    return balance.totalBalance;
  }

  // List all pools by finding shared objects of Pool type
  async findPoolsByPackage(): Promise<string[]> {
    try {
      // Query for shared objects created from our package
      const result = await this.client.queryEvents({
        query: {
          MoveModule: {
            package: PACKAGE_ID,
            module: "simple_amm",
          },
        },
        limit: 50,
      });

      const poolIds: string[] = [];

      // Look through events to find pool creation events
      for (const event of result.data) {
        if (event.type.includes("Pool") && "objectId" in event) {
          poolIds.push((event as any).objectId);
        }
      }

      return poolIds;
    } catch (error) {
      console.log(
        "Could not find pools via events, trying alternative method..."
      );
      return [];
    }
  }

  // Alternative method - get pool ID from transaction
  async getPoolFromTransaction(txDigest: string): Promise<string | null> {
    try {
      const txResult = await this.client.getTransactionBlock({
        digest: txDigest,
        options: {
          showObjectChanges: true,
        },
      });

      const poolObject = txResult.objectChanges?.find(
        (change) =>
          change.type === "created" &&
          change.objectType?.includes("simple_amm::Pool")
      );

      if (poolObject && "objectId" in poolObject) {
        return poolObject.objectId;
      }

      return null;
    } catch (error) {
      console.error("Error getting pool from transaction:", error);
      return null;
    }
  }
}

// Example usage and testing
async function main() {
  try {
    // Initialize client with existing keypair
    const ammClient = new SuiAMMClient();

    // Example workflow:
    console.log("=== AMM Testing Workflow ===");

    // 1. Mint some tokens for testing
    console.log("\n1. Minting tokens...");
    await ammClient.mintUSDC(BigInt(1000 * 1e6)); // 1000 USDC (6 decimals)

    // Add delay between transactions to avoid object version conflicts
    console.log("Waiting 3 seconds before next mint...");
    await new Promise((resolve) => setTimeout(resolve, 3000));

    await ammClient.mintMYTOKEN(BigInt(2000 * 1e6)); // 2000 MYTOKEN (6 decimals)

    // Add delay to ensure transactions are processed
    console.log("Waiting 3 seconds for transactions to complete...");
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // 2. Check balances
    console.log("\n2. Checking balances...");
    const usdcBalance = await ammClient.getBalance(USDC_TYPE);
    const mytokenBalance = await ammClient.getBalance(MYTOKEN_TYPE);
    console.log(`USDC Balance: ${usdcBalance}`);
    console.log(`MYTOKEN Balance: ${mytokenBalance}`);

    // 3. Create pool
    console.log("\n3. Creating pool...");
    const poolCreation = await ammClient.createPool(
      BigInt(500 * 1e6),
      BigInt(1000 * 1e6)
    ); // 1:2 ratio

    // Add delay after pool creation
    console.log("Waiting 5 seconds after pool creation...");
    await new Promise((resolve) => setTimeout(resolve, 5000));

    // 4. Get pool ID from the creation transaction
    let poolId: string | undefined = poolCreation.poolId;

    if (!poolId) {
      console.log("\n4. Trying to find pool ID from transaction...");
      poolId =
        (await ammClient.getPoolFromTransaction(poolCreation.digest)) ||
        undefined;
    }

    if (!poolId) {
      console.log(
        "\n4. Manually provide pool ID - check the transaction on explorer and update the code"
      );
      console.log(`Pool creation transaction: ${poolCreation.digest}`);
      // You can manually set the pool ID here if needed:
      // poolId = "0x..."; // Replace with actual pool ID from transaction
      throw new Error(
        "Pool ID not found. Please check the transaction and manually set the pool ID."
      );
    }

    console.log(`Pool ID: ${poolId}`);

    // 5. Check pool reserves
    console.log("\n5. Checking pool reserves...");
    const reserves = await ammClient.getPoolReserves(poolId);
    console.log(
      `Pool reserves - USDC: ${reserves.usdcReserve}, MYTOKEN: ${reserves.mytokenReserve}`
    );

    // 6. Calculate expected swap output
    console.log("\n6. Calculating swap amounts...");
    const swapAmountIn = BigInt(100 * 1e6); // 100 USDC
    const expectedOut = await ammClient.getAmountOut(
      swapAmountIn,
      BigInt(reserves.usdcReserve),
      BigInt(reserves.mytokenReserve)
    );
    console.log(
      `Swapping ${swapAmountIn} USDC should give ~${expectedOut} MYTOKEN`
    );

    // 7. Perform swap
    console.log("\n7. Performing swap...");
    await ammClient.swapUSDCToMYTOKEN(poolId, swapAmountIn);

    // Add delay after swap
    console.log("Waiting 3 seconds after swap...");
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // 8. Check updated reserves
    console.log("\n8. Checking updated pool reserves...");
    const newReserves = await ammClient.getPoolReserves(poolId);
    console.log(
      `New reserves - USDC: ${newReserves.usdcReserve}, MYTOKEN: ${newReserves.mytokenReserve}`
    );

    console.log("\n=== Testing Complete ===");
  } catch (error) {
    console.error("Error during testing:", error);
    console.log("\nIf the pool ID was not found automatically, you can:");
    console.log("1. Check the pool creation transaction on Sui Explorer");
    console.log("2. Find the Pool object ID in the transaction effects");
    console.log("3. Manually set the poolId variable in the code");
  }
}

// Export the client for use in other files
export { SuiAMMClient };

// Run main function if this file is executed directly
if (require.main === module) {
  main();
}
