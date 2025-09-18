module 0x0::usdc;

use sui::coin::{Self, TreasuryCap};
use sui::transfer;
use sui::tx_context::{Self, TxContext};

public struct USDC has drop {}

fun init(witness: USDC, ctx: &mut TxContext) {
    let (treasury, metadata) = coin::create_currency(
        witness,
        6,
        b"USDC",
        b"USD Coin",
        b"USD Stablecoin",
        option::none(),
        ctx,
    );

    transfer::public_transfer(treasury, tx_context::sender(ctx));
    transfer::public_share_object(metadata);
}


public fun mint(
    treasury: &mut TreasuryCap<USDC>,
    amount: u64,
    recipient: address,
    ctx: &mut TxContext,
) {
    let coins = coin::mint(treasury, amount, ctx);
    transfer::public_transfer(coins, recipient);
}
