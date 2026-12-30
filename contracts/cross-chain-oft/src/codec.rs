//! LayerZero V2 `OFTMsgCodec`, `OFTComposeMsgCodec`, and Type-3 options combiner.
//!
//! Byte-for-byte compatible with `@layerzerolabs/oft-evm`'s `OFTMsgCodec.sol`
//! and `OFTComposeMsgCodec.sol`.

use soroban_sdk::{Bytes, BytesN, Env};

pub const SEND_TO_LEN: u32 = 32;
pub const AMOUNT_SD_LEN: u32 = 8;
pub const MIN_OFT_MSG_LEN: u32 = SEND_TO_LEN + AMOUNT_SD_LEN; // 40 bytes
pub const COMPOSE_FROM_OFFSET: u32 = MIN_OFT_MSG_LEN; // 40
pub const COMPOSE_MSG_OFFSET: u32 = COMPOSE_FROM_OFFSET + 32; // 72

pub const OPTIONS_TYPE_3: u16 = 3;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DecodedOftMsg {
    pub send_to: BytesN<32>,
    pub amount_sd: u64,
    pub compose_from: Option<BytesN<32>>,
    pub compose_msg: Bytes,
}

/// Encodes an outbound OFT message matching `OFTMsgCodec.encode`:
/// - without compose: `send_to[32] || amount_sd_be[8]` (40 bytes)
/// - with compose:    `send_to[32] || amount_sd_be[8] || sender_bytes32[32] || compose_msg`
pub fn encode_oft_msg(
    env: &Env,
    send_to: &BytesN<32>,
    amount_sd: u64,
    sender_bytes32: Option<&BytesN<32>>,
    compose_msg: &Bytes,
) -> Bytes {
    let mut out = Bytes::from_slice(env, &send_to.to_array());
    out.extend_from_slice(&amount_sd.to_be_bytes());
    if !compose_msg.is_empty() {
        if let Some(sender) = sender_bytes32 {
            out.extend_from_slice(&sender.to_array());
        }
        out.append(compose_msg);
    }
    out
}

/// Decodes an inbound LayerZero OFT message (`OFTMsgCodec`).
/// Returns `None` if the payload is shorter than 40 bytes or has a truncated compose header.
pub fn decode_oft_msg(env: &Env, msg: &Bytes) -> Option<DecodedOftMsg> {
    let len = msg.len();
    if len < MIN_OFT_MSG_LEN {
        return None;
    }

    let mut to_arr = [0u8; 32];
    msg.slice(0..SEND_TO_LEN).copy_into_slice(&mut to_arr);
    let send_to = BytesN::from_array(env, &to_arr);

    let mut amt_arr = [0u8; 8];
    msg.slice(SEND_TO_LEN..MIN_OFT_MSG_LEN)
        .copy_into_slice(&mut amt_arr);
    let amount_sd = u64::from_be_bytes(amt_arr);

    if len == MIN_OFT_MSG_LEN {
        return Some(DecodedOftMsg {
            send_to,
            amount_sd,
            compose_from: None,
            compose_msg: Bytes::new(env),
        });
    }

    if len < COMPOSE_MSG_OFFSET {
        return None;
    }
    let mut from_arr = [0u8; 32];
    msg.slice(COMPOSE_FROM_OFFSET..COMPOSE_MSG_OFFSET)
        .copy_into_slice(&mut from_arr);
    let compose_from = BytesN::from_array(env, &from_arr);
    let compose_msg = msg.slice(COMPOSE_MSG_OFFSET..len);

    Some(DecodedOftMsg {
        send_to,
        amount_sd,
        compose_from: Some(compose_from),
        compose_msg,
    })
}

/// Encodes an OFT compose message handed to `EndpointV2::send_compose`, matching
/// `OFTComposeMsgCodec.encode`:
/// `nonce_be[8] || src_eid_be[4] || amount_ld_be[32] || compose_from[32] || compose_msg`
pub fn encode_compose_msg(
    env: &Env,
    nonce: u64,
    src_eid: u32,
    amount_ld: i128,
    compose_from: &BytesN<32>,
    compose_msg: &Bytes,
) -> Bytes {
    let mut out = Bytes::new(env);
    out.extend_from_slice(&nonce.to_be_bytes());
    out.extend_from_slice(&src_eid.to_be_bytes());
    // 32-byte big-endian unsigned uint256 representation of non-negative i128.
    out.extend_from_slice(&[0u8; 16]);
    out.extend_from_slice(&(amount_ld as u128).to_be_bytes());
    out.extend_from_slice(&compose_from.to_array());
    out.append(compose_msg);
    out
}

/// Validates a Type-3 LayerZero options blob (`0x0003` prefix, length >= 2).
pub fn is_valid_type3_options(options: &Bytes) -> bool {
    if options.len() < 2 {
        return false;
    }
    let prefix = u16::from_be_bytes([options.get_unchecked(0), options.get_unchecked(1)]);
    prefix == OPTIONS_TYPE_3
}

/// Combines enforced Type-3 options with caller-supplied extra Type-3 options.
/// Returns `None` if either non-empty blob lacks the `0x0003` Type-3 prefix.
pub fn combine_type3_options(enforced: &Bytes, extra: &Bytes) -> Option<Bytes> {
    if extra.is_empty() {
        return Some(enforced.clone());
    }
    if !is_valid_type3_options(extra) {
        return None;
    }
    if enforced.is_empty() {
        return Some(extra.clone());
    }
    if !is_valid_type3_options(enforced) {
        return None;
    }
    let mut combined = enforced.clone();
    combined.append(&extra.slice(2..extra.len()));
    Some(combined)
}
