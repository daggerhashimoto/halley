//! Checked fixed-point math over non-negative `i128` values.
//!
//! Every product goes through `U256`. Two `i128` magnitudes multiply to less
//! than 2^254, so the product itself cannot overflow; only narrowing the
//! quotient back to `i128` can, and that is checked.

use soroban_sdk::{Env, U256};

use crate::errors::Error;

/// Decimals of USD prices, NAV and nominal eUSD amounts.
pub const USD_DECIMALS: u32 = 7;

pub const BPS_DENOMINATOR: i128 = 10_000;

fn widen(env: &Env, value: i128) -> Result<U256, Error> {
    let magnitude = u128::try_from(value).map_err(|_| Error::MathOverflow)?;
    Ok(U256::from_u128(env, magnitude))
}

fn narrow(value: U256) -> Result<i128, Error> {
    value
        .to_u128()
        .and_then(|v| i128::try_from(v).ok())
        .ok_or(Error::MathOverflow)
}

/// `floor(a * b / denominator)`
pub fn mul_div_floor(env: &Env, a: i128, b: i128, denominator: i128) -> Result<i128, Error> {
    let product = widen(env, a)?
        .checked_mul(&widen(env, b)?)
        .ok_or(Error::MathOverflow)?;
    let quotient = product
        .checked_div(&widen(env, denominator)?)
        .ok_or(Error::MathOverflow)?;
    narrow(quotient)
}

/// `ceil(a * b / denominator)`
pub fn mul_div_ceil(env: &Env, a: i128, b: i128, denominator: i128) -> Result<i128, Error> {
    if denominator <= 0 {
        return Err(Error::MathOverflow);
    }
    let rounded_up = widen(env, a)?
        .checked_mul(&widen(env, b)?)
        .and_then(|product| product.checked_add(&U256::from_u128(env, denominator as u128 - 1)))
        .ok_or(Error::MathOverflow)?;
    let quotient = rounded_up
        .checked_div(&widen(env, denominator)?)
        .ok_or(Error::MathOverflow)?;
    narrow(quotient)
}

pub fn add(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_add(b).ok_or(Error::MathOverflow)
}

pub fn sub(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_sub(b).ok_or(Error::MathOverflow)
}

pub fn pow10(exponent: u32) -> Result<i128, Error> {
    10i128.checked_pow(exponent).ok_or(Error::MathOverflow)
}

/// USD value (7 decimals) of `quantity` raw token units at `price` (7 decimals).
///
/// The price scale carries straight through to the result, so the only divisor
/// left is the token's own `10^token_decimals`.
pub fn usd_value(
    env: &Env,
    quantity: i128,
    price: i128,
    token_decimals: u32,
) -> Result<i128, Error> {
    mul_div_floor(env, quantity, price, pow10(token_decimals)?)
}

/// Re-expresses an oracle price in 7-decimal USD, rounding down.
pub fn to_usd_decimals(price: i128, decimals: u32) -> Option<i128> {
    if decimals > USD_DECIMALS {
        let divisor = 10i128.checked_pow(decimals - USD_DECIMALS)?;
        price.checked_div(divisor)
    } else {
        let factor = 10i128.checked_pow(USD_DECIMALS - decimals)?;
        price.checked_mul(factor)
    }
}

/// True when `new` differs from `old` by strictly more than `bps`.
///
/// Compared by cross-multiplication, so a fractional excess is not rounded away.
pub fn deviates_beyond(env: &Env, old: i128, new: i128, bps: u32) -> Result<bool, Error> {
    let difference = sub(new, old)?.checked_abs().ok_or(Error::MathOverflow)?;
    let scaled_difference = widen(env, difference)?
        .checked_mul(&widen(env, BPS_DENOMINATOR)?)
        .ok_or(Error::MathOverflow)?;
    let allowed = widen(env, old)?
        .checked_mul(&U256::from_u32(env, bps))
        .ok_or(Error::MathOverflow)?;
    Ok(scaled_difference > allowed)
}
