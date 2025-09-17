module 0x0::simple_amm;

use sui::coin::{Self, Coin};
use sui::balance::{Self, Balance};
use sui::transfer;
use sui::object::{Self, UID};
use sui::tx_context::{Self, TxContext};
use 0x0::usdc::USDC;
use 0x0::mytoken::MYTOKEN;

/// The AMM pool struct that holds reserves of both tokens
public struct Pool has key {
    id: UID,
    usdc_reserve: Balance<USDC>,
    mytoken_reserve: Balance<MYTOKEN>,
}

/// Error codes
const EInsufficientLiquidity: u64 = 1;
const EInsufficientAmount: u64 = 2;
const EZeroAmount: u64 = 3;

/// Initialize the AMM pool with initial liquidity
public fun create_pool(
    usdc_coin: Coin<USDC>,
    mytoken_coin: Coin<MYTOKEN>,
    ctx: &mut TxContext
) {
    let usdc_amount = coin::value(&usdc_coin);
    let mytoken_amount = coin::value(&mytoken_coin);
    
    assert!(usdc_amount > 0, EZeroAmount);
    assert!(mytoken_amount > 0, EZeroAmount);
    
    let pool = Pool {
        id: object::new(ctx),
        usdc_reserve: coin::into_balance(usdc_coin),
        mytoken_reserve: coin::into_balance(mytoken_coin),
    };
    
    transfer::share_object(pool);
}

/// Add liquidity to the pool (simple version - doesn't maintain ratio)
public fun add_liquidity(
    pool: &mut Pool,
    usdc_coin: Coin<USDC>,
    mytoken_coin: Coin<MYTOKEN>,
    _ctx: &mut TxContext
) {
    let usdc_amount = coin::value(&usdc_coin);
    let mytoken_amount = coin::value(&mytoken_coin);
    
    assert!(usdc_amount > 0, EZeroAmount);
    assert!(mytoken_amount > 0, EZeroAmount);
    
    balance::join(&mut pool.usdc_reserve, coin::into_balance(usdc_coin));
    balance::join(&mut pool.mytoken_reserve, coin::into_balance(mytoken_coin));
}

/// Swap USDC for MYTOKEN
public fun swap_usdc_to_mytoken(
    pool: &mut Pool,
    usdc_in: Coin<USDC>,
    ctx: &mut TxContext
) {
    let usdc_amount = coin::value(&usdc_in);
    assert!(usdc_amount > 0, EZeroAmount);
    
    let usdc_reserve = balance::value(&pool.usdc_reserve);
    let mytoken_reserve = balance::value(&pool.mytoken_reserve);
    
    assert!(usdc_reserve > 0 && mytoken_reserve > 0, EInsufficientLiquidity);
    
    // Calculate output amount using constant product formula: (x + dx) * (y - dy) = x * y
    // dy = (y * dx) / (x + dx)
    let mytoken_out = (mytoken_reserve * usdc_amount) / (usdc_reserve + usdc_amount);
    
    assert!(mytoken_out > 0, EInsufficientAmount);
    assert!(mytoken_out < mytoken_reserve, EInsufficientLiquidity);
    
    // Add input USDC to pool
    balance::join(&mut pool.usdc_reserve, coin::into_balance(usdc_in));
    
    // Remove output MYTOKEN from pool and transfer to sender
    let mytoken_balance = balance::split(&mut pool.mytoken_reserve, mytoken_out);
    let mytoken_coin = coin::from_balance(mytoken_balance, ctx);
    transfer::public_transfer(mytoken_coin, tx_context::sender(ctx));
}

/// Swap MYTOKEN for USDC
public fun swap_mytoken_to_usdc(
    pool: &mut Pool,
    mytoken_in: Coin<MYTOKEN>,
    ctx: &mut TxContext
) {
    let mytoken_amount = coin::value(&mytoken_in);
    assert!(mytoken_amount > 0, EZeroAmount);
    
    let usdc_reserve = balance::value(&pool.usdc_reserve);
    let mytoken_reserve = balance::value(&pool.mytoken_reserve);
    
    assert!(usdc_reserve > 0 && mytoken_reserve > 0, EInsufficientLiquidity);
    
    // Calculate output amount using constant product formula
    let usdc_out = (usdc_reserve * mytoken_amount) / (mytoken_reserve + mytoken_amount);
    
    assert!(usdc_out > 0, EInsufficientAmount);
    assert!(usdc_out < usdc_reserve, EInsufficientLiquidity);
    
    // Add input MYTOKEN to pool
    balance::join(&mut pool.mytoken_reserve, coin::into_balance(mytoken_in));
    
    // Remove output USDC from pool and transfer to sender
    let usdc_balance = balance::split(&mut pool.usdc_reserve, usdc_out);
    let usdc_coin = coin::from_balance(usdc_balance, ctx);
    transfer::public_transfer(usdc_coin, tx_context::sender(ctx));
}

/// Get current reserves (view function)
public fun get_reserves(pool: &Pool): (u64, u64) {
    (
        balance::value(&pool.usdc_reserve),
        balance::value(&pool.mytoken_reserve)
    )
}

/// Calculate swap output amount (view function)
public fun get_amount_out(
    amount_in: u64,
    reserve_in: u64,
    reserve_out: u64
): u64 {
    assert!(amount_in > 0, EZeroAmount);
    assert!(reserve_in > 0 && reserve_out > 0, EInsufficientLiquidity);
    
    (reserve_out * amount_in) / (reserve_in + amount_in)
}