module 0x0::mytoken;

use sui::coin::{Self, TreasuryCap};
use sui::transfer;
use sui::tx_context::{Self, TxContext};

public struct MYTOKEN has drop {}

fun init(witness: MYTOKEN, ctx: &mut TxContext) {
    let (treasury, metadata) = coin::create_currency(
        witness,
        6,
        b"MTK",
        b"My Token",
        b"My Token coin",
        option::none(),
        ctx,
    );
    transfer::public_transfer(treasury, tx_context::sender(ctx));
    transfer::public_share_object(metadata);
}

public fun mint(
    treasury: &mut TreasuryCap<MYTOKEN>,
    amount: u64,
    recipient: address,
    ctx: &mut TxContext,
) {
    let coins = coin::mint(treasury, amount, ctx);
    transfer::public_transfer(coins, recipient);
}
