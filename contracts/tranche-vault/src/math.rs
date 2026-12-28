//! Checked fixed-point math over non-negative `i128` values.
//!
//! Every product goes through `U256`. Two `i128` magnitudes multiply to less
//! than 2^254, so the product itself cannot overflow; only narrowing the
//! quotient back to `i128` can, and that is checked.

use core::cmp::Ordering;

use soroban_sdk::{Env, U256};

use crate::errors::Error;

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

fn product(env: &Env, a: i128, b: i128) -> Result<U256, Error> {
    widen(env, a)?
        .checked_mul(&widen(env, b)?)
        .ok_or(Error::MathOverflow)
}

/// `floor(a * b / denominator)`
pub fn mul_div_floor(env: &Env, a: i128, b: i128, denominator: i128) -> Result<i128, Error> {
    let quotient = product(env, a, b)?
        .checked_div(&widen(env, denominator)?)
        .ok_or(Error::MathOverflow)?;
    narrow(quotient)
}

/// `ceil(a * b / denominator)`
pub fn mul_div_ceil(env: &Env, a: i128, b: i128, denominator: i128) -> Result<i128, Error> {
    if denominator <= 0 {
        return Err(Error::MathOverflow);
    }
    let quotient = product(env, a, b)?
        .checked_add(&U256::from_u128(env, denominator as u128 - 1))
        .and_then(|rounded_up| rounded_up.checked_div(&widen(env, denominator).ok()?))
        .ok_or(Error::MathOverflow)?;
    narrow(quotient)
}

/// `floor(a * b * bps / (denominator * 10_000))`, which only fails if
/// `a * b / denominator` does not fit.
pub fn mul_bps_div_floor(
    env: &Env,
    a: i128,
    b: i128,
    bps: u32,
    denominator: i128,
) -> Result<i128, Error> {
    // Three factors may not fit in 256 bits, so `bps` scales quotient and remainder.
    let product = product(env, a, b)?;
    let divisor = widen(env, denominator)?;
    let remainder = product
        .checked_rem_euclid(&divisor)
        .ok_or(Error::MathOverflow)?;
    let scaled_remainder = mul_div_floor(env, narrow(remainder)?, bps.into(), denominator)?;
    let quotient = narrow(product.div(&divisor))?;
    let scaled = self::product(env, quotient, bps.into())?.add(&widen(env, scaled_remainder)?);
    narrow(scaled.div(&widen(env, BPS_DENOMINATOR)?))
}

pub fn add(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_add(b).ok_or(Error::MathOverflow)
}

pub fn sub(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_sub(b).ok_or(Error::MathOverflow)
}

pub fn mul(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_mul(b).ok_or(Error::MathOverflow)
}

/// Orders `value` against `bps` of `reference`.
///
/// Compared by cross-multiplication, so a fractional shortfall is not rounded away.
pub fn compare_bps(env: &Env, value: i128, reference: i128, bps: u32) -> Result<Ordering, Error> {
    let scaled = product(env, value, BPS_DENOMINATOR)?;
    Ok(scaled.cmp(&product(env, reference, bps.into())?))
}

/// `value / reference` in basis points for display, rounded down. `u32::MAX`
/// stands for a ratio that is unbounded or does not fit.
pub fn ratio_bps(env: &Env, value: i128, reference: i128) -> u32 {
    mul_div_floor(env, value, BPS_DENOMINATOR, reference)
        .ok()
        .and_then(|bps| u32::try_from(bps).ok())
        .unwrap_or(u32::MAX)
}
