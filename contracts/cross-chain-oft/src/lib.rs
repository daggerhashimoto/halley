#![no_std]
//! CrossChainOft: LayerZero V2 wire-compatible SEP-41 Omnichain Fungible Token
//! for bridged yield shares (e.g. Base Morpho `STEAKUSDC` -> `hSTEAKUSDC`,
//! Base Spark `sUSDS` -> `hSUSDS`).
//!
//! * **Exact SEP-41 backing**: `decimals == shared_decimals == 8`, matching
//!   `YieldOFTAdapter.SHARED_DECIMALS = 8` on Base/Arbitrum. Local transfers are
//!   non-rebasing and exact-amount with no clawback, so the token plugs straight
//!   into `ElasticVault` and preserves every Lean-proved vault invariant.
//! * **Mint/burn discipline**: Only verified LayerZero `lz_receive` calls (cleared
//!   through `EndpointV2::clear`) may mint, and only `send` (burning back to a
//!   peered EVM `YieldOFTAdapter`) may burn. Public `burn`/`burn_from` are disabled.

pub mod codec;
pub mod lz;

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{
    address_payload::AddressPayload, contract, contracterror, contractevent, contractimpl,
    contracttype, panic_with_error, token::TokenClient, Address, Bytes, BytesN, Env, MuxedAddress,
    String, Vec,
};
use stellar_tokens::fungible::{
    burnable::{emit_burn, FungibleBurnable},
    total_supply::{decrease_total_supply, FungibleTotalSupply, TotalSupply},
    Base, FungibleToken,
};

use codec::{combine_type3_options, decode_oft_msg, encode_compose_msg, encode_oft_msg};
use lz::{
    EndpointV2Client, EnforcedOptionParam, MessagingFee, MessagingParams, MessagingReceipt,
    OFTFeeDetail, OFTLimit, OFTReceipt, Origin, SendParam,
};

/// Local and shared wire decimals (matches `YieldOFTAdapter.SHARED_DECIMALS`).
pub const DECIMALS: u32 = 8;
pub const SHARED_DECIMALS: u32 = 8;
/// LayerZero OFT message types for enforced options.
pub const MSG_TYPE_SEND: u32 = 1;
pub const MSG_TYPE_SEND_AND_CALL: u32 = 2;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    SlippageExceeded = 2,
    AmountOverflow = 3,
    NoPeer = 4,
    InvalidPeer = 5,
    InvalidMessage = 6,
    InvalidOptions = 7,
    EmptyOptions = 8,
    Paused = 9,
    UseBridgeSend = 10,
    InvalidSenderAddress = 11,
    InvalidFee = 12,
    ZroNotSupported = 13,
    DecimalsLocked = 14,
    InvalidDecimals = 15,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Owner,
    Endpoint,
    Paused,
    DecimalsLocked,
    Peer(u32),
    EnforcedOptions(u32, u32),
    ContractRecipient(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OftSent {
    #[topic]
    pub guid: BytesN<32>,
    #[topic]
    pub dst_eid: u32,
    pub from: Address,
    pub amount_sent_ld: i128,
    pub amount_received_ld: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OftReceived {
    #[topic]
    pub guid: BytesN<32>,
    #[topic]
    pub src_eid: u32,
    pub to: Address,
    pub amount_received_ld: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PeerSet {
    #[topic]
    pub eid: u32,
    pub peer: Option<BytesN<32>>,
}

#[contract]
pub struct CrossChainOft;

#[contractimpl]
impl CrossChainOft {
    /// Initializes the SEP-41 token metadata, LayerZero `EndpointV2`, and `delegate`.
    /// Calls `EndpointV2::set_delegate` so `delegate` can immediately configure ULN DVNs.
    pub fn __constructor(
        env: Env,
        owner: Address,
        endpoint: Address,
        delegate: Address,
        name: String,
        symbol: String,
    ) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Endpoint, &endpoint);
        env.storage().instance().set(&DataKey::Paused, &false);
        Base::set_metadata(&env, DECIMALS, name, symbol);
        EndpointV2Client::new(&env, &endpoint)
            .set_delegate(&env.current_contract_address(), &Some(delegate));
        extend_instance(&env);
    }

    // ---- OApp / OFT Metadata & Admin ----

    pub fn owner(env: Env) -> Address {
        owner(&env)
    }

    pub fn endpoint(env: Env) -> Address {
        endpoint(&env)
    }

    /// One-time pre-mint override of local & shared wire decimals (`6..=8`).
    ///
    /// Defaults to `8` (matching 18-dec EVM tokens on `YieldOFTAdapter`). Set
    /// to `6` for 6-decimal EVM tokens (such as Maple `syrupUSDC` on
    /// `YieldOFTAdapter6`) before any tokens are minted.
    pub fn set_decimals(env: Env, decimals: u32) -> Result<(), Error> {
        owner(&env).require_auth();
        if env
            .storage()
            .instance()
            .get(&DataKey::DecimalsLocked)
            .unwrap_or(false)
            || TotalSupply::total_supply(&env) > 0
        {
            return Err(Error::DecimalsLocked);
        }
        if !(6..=8).contains(&decimals) {
            return Err(Error::InvalidDecimals);
        }
        let name = Base::name(&env);
        let symbol = Base::symbol(&env);
        Base::set_metadata(&env, decimals, name, symbol);
        env.storage()
            .instance()
            .set(&DataKey::DecimalsLocked, &true);
        extend_instance(&env);
        Ok(())
    }

    pub fn shared_decimals(env: Env) -> u32 {
        Base::decimals(&env)
    }

    pub fn decimal_conversion_rate(_env: Env) -> i128 {
        1
    }

    pub fn oft_version(_env: Env) -> (u64, u64) {
        (1, 1)
    }

    pub fn oapp_version(_env: Env) -> (u64, u64) {
        (1, 2)
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    pub fn peer(env: Env, eid: u32) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::Peer(eid))
    }

    pub fn set_peer(env: Env, eid: u32, peer: Option<BytesN<32>>) {
        owner(&env).require_auth();
        match &peer {
            Some(p) => env.storage().instance().set(&DataKey::Peer(eid), p),
            None => env.storage().instance().remove(&DataKey::Peer(eid)),
        }
        PeerSet { eid, peer }.publish(&env);
        extend_instance(&env);
    }

    pub fn set_delegate(env: Env, new_delegate: Option<Address>) {
        owner(&env).require_auth();
        EndpointV2Client::new(&env, &endpoint(&env))
            .set_delegate(&env.current_contract_address(), &new_delegate);
        extend_instance(&env);
    }

    pub fn enforced_options(env: Env, eid: u32, msg_type: u32) -> Option<Bytes> {
        env.storage()
            .instance()
            .get(&DataKey::EnforcedOptions(eid, msg_type))
    }

    pub fn set_enforced_options(env: Env, options: Vec<EnforcedOptionParam>) -> Result<(), Error> {
        owner(&env).require_auth();
        for param in options.iter() {
            match param.options {
                Some(ref bytes) => {
                    if !codec::is_valid_type3_options(bytes) {
                        return Err(Error::InvalidOptions);
                    }
                    env.storage()
                        .instance()
                        .set(&DataKey::EnforcedOptions(param.eid, param.msg_type), bytes);
                }
                None => {
                    env.storage()
                        .instance()
                        .remove(&DataKey::EnforcedOptions(param.eid, param.msg_type));
                }
            }
        }
        extend_instance(&env);
        Ok(())
    }

    /// Marks a 32-byte contract payload as a Soroban contract recipient (`C...`)
    /// so plain (non-composed) inbound OFT transfers can mint directly into it.
    pub fn set_contract_recipient(env: Env, contract_id: BytesN<32>, enabled: bool) {
        owner(&env).require_auth();
        let key = DataKey::ContractRecipient(contract_id);
        if enabled {
            env.storage().instance().set(&key, &true);
        } else {
            env.storage().instance().remove(&key);
        }
        extend_instance(&env);
    }

    pub fn set_paused(env: Env, paused: bool) {
        owner(&env).require_auth();
        env.storage().instance().set(&DataKey::Paused, &paused);
        extend_instance(&env);
    }

    pub fn combine_options(
        env: Env,
        eid: u32,
        msg_type: u32,
        extra_options: Bytes,
    ) -> Result<Bytes, Error> {
        let enforced = env
            .storage()
            .instance()
            .get(&DataKey::EnforcedOptions(eid, msg_type))
            .unwrap_or_else(|| Bytes::new(&env));
        combine_type3_options(&enforced, &extra_options).ok_or(Error::InvalidOptions)
    }

    // ---- LayerZero V2 OFT Quotes & Outbound Send ----

    pub fn quote_oft(
        env: Env,
        _from: Address,
        send_param: SendParam,
    ) -> Result<(OFTLimit, Vec<OFTFeeDetail>, OFTReceipt), Error> {
        let amount = validate_send_amount(&send_param)?;
        let limit = OFTLimit {
            min_amount_ld: 0,
            max_amount_ld: i128::from(u64::MAX),
        };
        let receipt = OFTReceipt {
            amount_sent_ld: amount,
            amount_received_ld: amount,
        };
        Ok((limit, Vec::new(&env), receipt))
    }

    pub fn quote_send(
        env: Env,
        from: Address,
        send_param: SendParam,
        pay_in_zro: bool,
    ) -> Result<MessagingFee, Error> {
        if pay_in_zro {
            return Err(Error::ZroNotSupported);
        }
        let amount_sd = validate_send_amount_sd(&send_param)?;
        let params = build_messaging_params(&env, &from, &send_param, amount_sd, false)?;
        let ep = EndpointV2Client::new(&env, &endpoint(&env));
        Ok(ep.quote(&env.current_contract_address(), &params))
    }

    /// Burns `send_param.amount_ld` from `from` and dispatches an OFT message via
    /// LayerZero `EndpointV2`, transferring `fee.native_fee` of native XLM from
    /// `from` into `EndpointV2` as required by Stellar's `EndpointV2::send`.
    pub fn send(
        env: Env,
        from: Address,
        send_param: SendParam,
        fee: MessagingFee,
        refund_address: Address,
    ) -> Result<(MessagingReceipt, OFTReceipt), Error> {
        from.require_auth();
        if Self::is_paused(env.clone()) {
            return Err(Error::Paused);
        }
        if fee.zro_fee > 0 {
            return Err(Error::ZroNotSupported);
        }
        if fee.native_fee < 0 {
            return Err(Error::InvalidFee);
        }

        let amount_sd = validate_send_amount_sd(&send_param)?;
        let amount_ld = i128::from(amount_sd);
        let params = build_messaging_params(&env, &from, &send_param, amount_sd, false)?;

        // Burn from `from` (already authorized above).
        Base::update(&env, Some(&from), None, amount_ld);
        decrease_total_supply(&env, amount_ld);
        emit_burn(&env, &from, amount_ld);

        // Pay native XLM fee directly into EndpointV2 before invoking `send`.
        let ep_addr = endpoint(&env);
        let ep = EndpointV2Client::new(&env, &ep_addr);
        if fee.native_fee > 0 {
            let native = ep.native_token();
            TokenClient::new(&env, &native).transfer(&from, &ep_addr, &fee.native_fee);
        }

        let msg_receipt = ep.send(&env.current_contract_address(), &params, &refund_address);
        let oft_receipt = OFTReceipt {
            amount_sent_ld: amount_ld,
            amount_received_ld: amount_ld,
        };

        OftSent {
            guid: msg_receipt.guid.clone(),
            dst_eid: send_param.dst_eid,
            from,
            amount_sent_ld: amount_ld,
            amount_received_ld: amount_ld,
        }
        .publish(&env);
        extend_instance(&env);

        Ok((msg_receipt, oft_receipt))
    }

    // ---- LayerZero V2 ILayerZeroReceiver ----

    pub fn allow_initialize_path(env: Env, origin: Origin) -> bool {
        matches!(
            env.storage().instance().get::<DataKey, BytesN<32>>(&DataKey::Peer(origin.src_eid)),
            Some(p) if p == origin.sender
        )
    }

    /// Unordered delivery (0 = no strict nonce ordering required).
    pub fn next_nonce(_env: Env, _src_eid: u32, _sender: BytesN<32>) -> u64 {
        0
    }

    /// Permissionless delivery entrypoint invoked by the LayerZero Executor (or anyone).
    /// Authenticity and replay protection are enforced by `EndpointV2::clear`.
    pub fn lz_receive(
        env: Env,
        _executor: Address,
        origin: Origin,
        guid: BytesN<32>,
        message: Bytes,
        _extra_data: Bytes,
        _value: i128,
    ) -> Result<(), Error> {
        if Self::is_paused(env.clone()) {
            return Err(Error::Paused);
        }
        let expected_peer: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Peer(origin.src_eid))
            .ok_or(Error::NoPeer)?;
        if expected_peer != origin.sender {
            return Err(Error::InvalidPeer);
        }

        let this = env.current_contract_address();
        let ep = EndpointV2Client::new(&env, &endpoint(&env));
        // Consumes the DVN-verified payload hash on EndpointV2 (prevents forgery & replay).
        ep.clear(&this, &origin, &this, &guid, &message);

        let decoded = decode_oft_msg(&env, &message).ok_or(Error::InvalidMessage)?;
        if decoded.amount_sd == 0 {
            return Err(Error::InvalidAmount);
        }
        let amount_ld = i128::from(decoded.amount_sd);

        // Composed messages always target a Soroban contract (C...); plain transfers target
        // an Ed25519 account (G...) unless explicitly registered as a contract recipient.
        let has_compose = !decoded.compose_msg.is_empty();
        let is_contract_recipient = has_compose
            || env
                .storage()
                .instance()
                .get(&DataKey::ContractRecipient(decoded.send_to.clone()))
                .unwrap_or(false);
        let recipient = if is_contract_recipient {
            AddressPayload::ContractIdHash(decoded.send_to).to_address(&env)
        } else {
            AddressPayload::AccountIdPublicKeyEd25519(decoded.send_to).to_address(&env)
        };

        if TotalSupply::total_supply(&env) == 0 {
            env.storage()
                .instance()
                .set(&DataKey::DecimalsLocked, &true);
        }
        TotalSupply::mint(&env, &recipient, amount_ld);

        if let Some(compose_from) = decoded.compose_from {
            if has_compose {
                let composed = encode_compose_msg(
                    &env,
                    origin.nonce,
                    origin.src_eid,
                    amount_ld,
                    &compose_from,
                    &decoded.compose_msg,
                );
                ep.send_compose(&this, &recipient, &guid, &0, &composed);
            }
        }

        OftReceived {
            guid,
            src_eid: origin.src_eid,
            to: recipient,
            amount_received_ld: amount_ld,
        }
        .publish(&env);
        extend_instance(&env);
        Ok(())
    }
}

// ---- SEP-41 via OpenZeppelin TotalSupply ----

#[contractimpl(contracttrait)]
impl FungibleToken for CrossChainOft {
    type ContractType = TotalSupply;

    fn transfer(e: &Env, from: Address, to: MuxedAddress, amount: i128) {
        Base::transfer(e, &from, &to, amount);
        extend_instance(e);
    }

    fn transfer_from(e: &Env, spender: Address, from: Address, to: Address, amount: i128) {
        Base::transfer_from(e, &spender, &from, &to, amount);
        extend_instance(e);
    }

    fn approve(e: &Env, owner: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        Base::approve(e, &owner, &spender, amount, live_until_ledger);
        extend_instance(e);
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for CrossChainOft {}

#[contractimpl(contracttrait)]
impl FungibleBurnable for CrossChainOft {
    /// Disabled so users cannot accidentally destroy bridged backing; use `send`.
    fn burn(e: &Env, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseBridgeSend);
    }

    fn burn_from(e: &Env, _spender: Address, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseBridgeSend);
    }
}

fn owner(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .expect("owner set in constructor")
}

fn endpoint(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Endpoint)
        .expect("endpoint set in constructor")
}

fn validate_send_amount(send_param: &SendParam) -> Result<i128, Error> {
    if send_param.amount_ld <= 0 || send_param.min_amount_ld < 0 {
        return Err(Error::InvalidAmount);
    }
    if send_param.amount_ld < send_param.min_amount_ld {
        return Err(Error::SlippageExceeded);
    }
    if send_param.amount_ld > i128::from(u64::MAX) {
        return Err(Error::AmountOverflow);
    }
    Ok(send_param.amount_ld)
}

fn validate_send_amount_sd(send_param: &SendParam) -> Result<u64, Error> {
    let amt = validate_send_amount(send_param)?;
    u64::try_from(amt).map_err(|_| Error::AmountOverflow)
}

fn address_to_bytes32(addr: &Address) -> Result<BytesN<32>, Error> {
    match addr.to_payload() {
        Some(AddressPayload::AccountIdPublicKeyEd25519(b))
        | Some(AddressPayload::ContractIdHash(b)) => Ok(b),
        None => Err(Error::InvalidSenderAddress),
    }
}

fn build_messaging_params(
    env: &Env,
    from: &Address,
    send_param: &SendParam,
    amount_sd: u64,
    pay_in_zro: bool,
) -> Result<MessagingParams, Error> {
    let peer: BytesN<32> = env
        .storage()
        .instance()
        .get(&DataKey::Peer(send_param.dst_eid))
        .ok_or(Error::NoPeer)?;

    let has_compose = !send_param.compose_msg.is_empty();
    let msg_type = if has_compose {
        MSG_TYPE_SEND_AND_CALL
    } else {
        MSG_TYPE_SEND
    };
    let enforced = env
        .storage()
        .instance()
        .get(&DataKey::EnforcedOptions(send_param.dst_eid, msg_type))
        .unwrap_or_else(|| Bytes::new(env));
    let options =
        combine_type3_options(&enforced, &send_param.extra_options).ok_or(Error::InvalidOptions)?;
    if options.is_empty() {
        return Err(Error::EmptyOptions);
    }

    let sender_b32 = if has_compose {
        Some(address_to_bytes32(from)?)
    } else {
        None
    };
    let message = encode_oft_msg(
        env,
        &send_param.to,
        amount_sd,
        sender_b32.as_ref(),
        &send_param.compose_msg,
    );

    Ok(MessagingParams {
        dst_eid: send_param.dst_eid,
        message,
        options,
        pay_in_zro,
        receiver: peer,
    })
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}
