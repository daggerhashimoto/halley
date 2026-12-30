//! Decoder for `BaseRatePusher`'s compact big-endian wire payload.
//!
//! Wire format (`10 + 48 * count` bytes):
//!   - `version`:   u8 = 1                       (offset 0, 1 byte)
//!   - `timestamp`: u64 big-endian               (offset 1, 8 bytes)
//!   - `count`:     u8 (1..=8)                   (offset 9, 1 byte)
//!   - `count` entries of 48 bytes each:
//!       - `stellar_asset_id`: BytesN<32>        (32 bytes)
//!       - `rate_1e18`:        u128 big-endian   (16 bytes)

use soroban_sdk::{contracttype, Bytes, BytesN, Env, Vec};

pub const PAYLOAD_VERSION: u8 = 1;
pub const HEADER_LEN: u32 = 10;
pub const ENTRY_LEN: u32 = 48;
pub const MAX_FEEDS: u8 = 8;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateEntry {
    pub asset_id: BytesN<32>,
    pub rate_1e18: u128,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DecodedRateBatch {
    pub timestamp: u64,
    pub entries: Vec<RateEntry>,
}

pub fn decode_rate_batch(env: &Env, payload: &Bytes) -> Option<DecodedRateBatch> {
    let len = payload.len();
    if len < HEADER_LEN {
        return None;
    }

    let version = payload.get_unchecked(0);
    if version != PAYLOAD_VERSION {
        return None;
    }

    let mut ts_bytes = [0u8; 8];
    payload.slice(1..9).copy_into_slice(&mut ts_bytes);
    let timestamp = u64::from_be_bytes(ts_bytes);

    let count = payload.get_unchecked(9);
    if count == 0 || count > MAX_FEEDS {
        return None;
    }

    let expected_len = HEADER_LEN.checked_add(u32::from(count).checked_mul(ENTRY_LEN)?)?;
    if len != expected_len {
        return None;
    }

    let mut entries = Vec::new(env);
    for i in 0..u32::from(count) {
        let base = HEADER_LEN + i * ENTRY_LEN;
        let mut id_bytes = [0u8; 32];
        payload
            .slice(base..base + 32)
            .copy_into_slice(&mut id_bytes);

        let mut rate_bytes = [0u8; 16];
        payload
            .slice(base + 32..base + ENTRY_LEN)
            .copy_into_slice(&mut rate_bytes);

        entries.push_back(RateEntry {
            asset_id: BytesN::from_array(env, &id_bytes),
            rate_1e18: u128::from_be_bytes(rate_bytes),
        });
    }

    Some(DecodedRateBatch { timestamp, entries })
}

#[cfg(test)]
pub fn encode_rate_batch(env: &Env, timestamp: u64, entries: &[(BytesN<32>, u128)]) -> Bytes {
    let mut out = Bytes::new(env);
    out.push_back(PAYLOAD_VERSION);
    out.extend_from_slice(&timestamp.to_be_bytes());
    out.push_back(entries.len() as u8);
    for (asset_id, rate) in entries {
        out.extend_from_slice(&asset_id.to_array());
        out.extend_from_slice(&rate.to_be_bytes());
    }
    out
}
