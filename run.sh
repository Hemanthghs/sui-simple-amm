#!/bin/bash

# ============================================
# DEBUG AND CONTINUE AMM TESTING
# ============================================

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

print_header() { echo -e "${CYAN}# ============================================${NC}"; echo -e "${CYAN}# $1${NC}"; echo -e "${CYAN}# ============================================${NC}"; }
print_step() { echo -e "${BLUE}$1${NC}"; }
print_success() { echo -e "${GREEN}✅ $1${NC}"; }
print_error() { echo -e "${RED}❌ $1${NC}"; }
print_info() { echo -e "${YELLOW}ℹ️  $1${NC}"; }

print_header "DEBUG AND CONTINUE AMM TESTING"

# ============================================
# STEP 1: LOAD EXISTING VARIABLES OR SET THEM
# ============================================
print_step "Loading existing variables..."

# Try to load from local_amm_vars.sh if it exists
if [ -f "local_amm_vars.sh" ]; then
    source ./local_amm_vars.sh
    print_success "Loaded variables from local_amm_vars.sh"
else
    print_info "No local_amm_vars.sh found. Please set variables manually:"
    
    read -p "Enter PACKAGE_ID: " PACKAGE_ID
    read -p "Enter POOL_ID: " POOL_ID  
    read -p "Enter USDC_TREASURY_CAP: " USDC_TREASURY_CAP
    read -p "Enter MYTOKEN_TREASURY_CAP: " MYTOKEN_TREASURY_CAP
    
    export PACKAGE_ID
    export POOL_ID
    export USDC_TREASURY_CAP
    export MYTOKEN_TREASURY_CAP
    export YOUR_ADDRESS=$(sui client active-address)
fi

print_success "Current variables:"
echo "PACKAGE_ID: $PACKAGE_ID"
echo "POOL_ID: $POOL_ID"
echo "USDC_TREASURY_CAP: $USDC_TREASURY_CAP"
echo "MYTOKEN_TREASURY_CAP: $MYTOKEN_TREASURY_CAP"
echo "YOUR_ADDRESS: $YOUR_ADDRESS"
echo ""

# Validate variables
if [[ -z "$PACKAGE_ID" || -z "$POOL_ID" || -z "$USDC_TREASURY_CAP" || -z "$MYTOKEN_TREASURY_CAP" ]]; then
    print_error "Missing required variables. Please check and try again."
    exit 1
fi

# ============================================
# STEP 2: CHECK CURRENT STATUS
# ============================================
print_header "CHECKING CURRENT STATUS"

print_step "Checking if local testnet is running..."
if pgrep -f "sui-test-validator" > /dev/null; then
    print_success "Local testnet is running"
else
    print_info "Starting local testnet..."
    sui-test-validator &
    sleep 5
fi

print_step "Switching to local environment..."
sui client switch --env local > /dev/null 2>&1

print_step "Checking SUI balance..."
BALANCE=$(sui client gas --json 2>/dev/null | jq -r '.[0].balance // "0"')
print_info "Current SUI balance: $BALANCE MIST"

if [ "$BALANCE" -lt 100000000 ]; then
    print_step "Requesting more SUI tokens..."
    sui client faucet
    sleep 2
fi

print_step "Checking pool reserves..."
sui client call \
  --package $PACKAGE_ID \
  --module simple_amm \
  --function get_reserves \
  --args $POOL_ID \
  --gas-budget 5000000

echo ""

# ============================================
# STEP 3: MANUAL SWAP TEST (DEBUG)
# ============================================
print_header "MANUAL SWAP TEST WITH DEBUG"

# First, let's mint a small amount for testing
print_step "Minting 50 USDC for debug swap..."
DEBUG_USDC_OUTPUT=$(sui client call \
  --package $PACKAGE_ID \
  --module usdc \
  --function mint \
  --args $USDC_TREASURY_CAP 50000000 $YOUR_ADDRESS \
  --gas-budget 10000000 2>&1)

echo "$DEBUG_USDC_OUTPUT"

# Extract coin ID
DEBUG_USDC_COIN=$(echo "$DEBUG_USDC_OUTPUT" | grep -oE "0x[a-fA-F0-9]{64}" | head -1)
if [ -z "$DEBUG_USDC_COIN" ]; then
    print_info "Could not extract coin ID automatically."
    read -p "Enter the USDC coin ID from the output above: " DEBUG_USDC_COIN
fi

print_success "Debug USDC coin: $DEBUG_USDC_COIN"

# Now try the swap with detailed output
print_step "Attempting USDC to MYTOKEN swap with debug info..."

# Check the swap calculation first
print_step "Calculating expected output..."
sui client call \
  --package $PACKAGE_ID \
  --module simple_amm \
  --function get_amount_out \
  --args 50000000 1000000000 2000000000 \
  --gas-budget 5000000

# Try the actual swap
print_step "Executing swap..."
SWAP_OUTPUT=$(sui client call \
  --package $PACKAGE_ID \
  --module simple_amm \
  --function swap_usdc_to_mytoken \
  --args $POOL_ID $DEBUG_USDC_COIN \
  --gas-budget 15000000 2>&1)

echo "=== SWAP OUTPUT ==="
echo "$SWAP_OUTPUT"
echo "=================="

if [[ "$SWAP_OUTPUT" == *"error"* ]] || [[ "$SWAP_OUTPUT" == *"Error"* ]]; then
    print_error "Swap failed! Let's debug the issue..."
    
    # Check if pool exists
    print_step "Checking if pool object exists..."
    sui client object $POOL_ID
    
    # Check if coin exists  
    print_step "Checking if coin object exists..."
    sui client object $DEBUG_USDC_COIN
    
    # Check module functions
    print_step "Checking available functions..."
    sui client call --help
    
else
    print_success "Swap executed successfully!"
    RECEIVED_MYTOKEN=$(echo "$SWAP_OUTPUT" | grep -oE "0x[a-fA-F0-9]{64}" | tail -1)
    if [ ! -z "$RECEIVED_MYTOKEN" ]; then
        print_info "Received MYTOKEN coin: $RECEIVED_MYTOKEN"
    fi
fi

echo ""

# ============================================
# STEP 4: CONTINUE FULL TESTING (IF SWAP WORKED)
# ============================================
print_header "CONTINUE FULL TESTING"

read -p "Did the debug swap work? Continue with full testing? (y/n): " CONTINUE_TESTING

if [[ "$CONTINUE_TESTING" == "y" || "$CONTINUE_TESTING" == "Y" ]]; then
    
    # Mint tokens for full testing
    print_step "Minting 100 USDC for full testing..."
    FULL_USDC_OUTPUT=$(sui client call \
      --package $PACKAGE_ID \
      --module usdc \
      --function mint \
      --args $USDC_TREASURY_CAP 100000000 $YOUR_ADDRESS \
      --gas-budget 10000000 2>&1)
    
    FULL_USDC_COIN=$(echo "$FULL_USDC_OUTPUT" | grep -oE "0x[a-fA-F0-9]{64}" | head -1)
    if [ -z "$FULL_USDC_COIN" ]; then
        read -p "Enter USDC coin ID: " FULL_USDC_COIN
    fi
    
    print_step "Minting 150 MYTOKEN for full testing...")
    FULL_MYTOKEN_OUTPUT=$(sui client call \
      --package $PACKAGE_ID \
      --module mytoken \
      --function mint \
      --args $MYTOKEN_TREASURY_CAP 150000000 $YOUR_ADDRESS \
      --gas-budget 10000000 2>&1)
    
    FULL_MYTOKEN_COIN=$(echo "$FULL_MYTOKEN_OUTPUT" | grep -oE "0x[a-fA-F0-9]{64}" | head -1)
    if [ -z "$FULL_MYTOKEN_COIN" ]; then
        read -p "Enter MYTOKEN coin ID: " FULL_MYTOKEN_COIN
    fi
    
    # Test both swaps
    print_step "Testing USDC → MYTOKEN swap..."
    sui client call \
      --package $PACKAGE_ID \
      --module simple_amm \
      --function swap_usdc_to_mytoken \
      --args $POOL_ID $FULL_USDC_COIN \
      --gas-budget 15000000
    
    print_step "Testing MYTOKEN → USDC swap..."
    sui client call \
      --package $PACKAGE_ID \
      --module simple_amm \
      --function swap_mytoken_to_usdc \
      --args $POOL_ID $FULL_MYTOKEN_COIN \
      --gas-budget 15000000
    
    # Check final reserves
    print_step "Checking final reserves..."
    sui client call \
      --package $PACKAGE_ID \
      --module simple_amm \
      --function get_reserves \
      --args $POOL_ID \
      --gas-budget 5000000
    
    print_success "Full testing completed!"
    
else
    print_info "Testing stopped. Check the error messages above to debug the issue."
fi

# ============================================
# STEP 5: TROUBLESHOOTING GUIDE
# ============================================
print_header "TROUBLESHOOTING GUIDE"

cat << 'EOF'
Common issues and solutions:

1. "Package not found" error:
   - Check if PACKAGE_ID is correct
   - Verify package was published: sui client objects

2. "Object not found" error:
   - Check if POOL_ID exists: sui client object $POOL_ID
   - Check if coin IDs are correct: sui client object $COIN_ID

3. "Insufficient gas" error:
   - Request more SUI: sui client faucet
   - Increase gas budget: --gas-budget 20000000

4. "Module not found" error:
   - Verify module names in your Move.toml
   - Check if all modules were published correctly

5. "Function not found" error:
   - Check function names match exactly
   - Verify function is public

6. Local testnet issues:
   - Restart: pkill sui-test-validator && sui-test-validator &
   - Reset environment: sui client switch --env local

Manual commands to try:
- List objects: sui client objects
- Check gas: sui client gas
- Check envs: sui client envs
- Object details: sui client object OBJECT_ID
EOF

print_header "DEBUG SESSION COMPLETE"
print_info "Use the troubleshooting guide above to resolve any issues"