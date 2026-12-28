//! Unit conversions from Lazer's wire format.

use crate::DECIMALS;

const MICROS_PER_SEC: u64 = 1_000_000;
const BPS: i128 = 10_000;

/// Lazer dates everything in microseconds; ledgers and SEP-40 use seconds.
pub fn micros_to_secs(micros: u64) -> u64 {
    micros / MICROS_PER_SEC
}

/// Re-expresses `price * 10^exponent` USD with 7 decimals, rounding down.
pub fn to_usd(price: i128, exponent: i32) -> Option<i128> {
    let shift = exponent.checked_add(DECIMALS as i32)?;
    let factor = 10i128.checked_pow(shift.unsigned_abs())?;
    if shift >= 0 {
        price.checked_mul(factor)
    } else {
        Some(price / factor)
    }
}

/// Both values share the feed's exponent, so it cancels out of the ratio.
pub fn confidence_within(price: i128, confidence: i128, max_conf_bps: u32) -> bool {
    confidence >= 0 && confidence * BPS <= price * i128::from(max_conf_bps)
}
