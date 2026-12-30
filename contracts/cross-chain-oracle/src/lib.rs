#![no_std]
//! CrossChainRateOracle: LayerZero V2 receiver + SEP-40 `PriceFeed` on Stellar.
//!
//! Receives verified `BaseRatePusher` share-rate batches (18-dec asset/USDC rate)
//! over LayerZero V2, stores a 5-sample ring buffer per registered Stellar OFT
//! token, and serves live 8-decimal USD prices (`rate_1e18 * usdc_usd / 1e18`)
//! via the standard SEP-40 interface consumed directly by `ElasticVault`.

pub mod codec;
pub mod lz;

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{
    address_payload::AddressPayload, contract, contracterror, contractevent, contractimpl,
    contracttype, Address, Bytes, BytesN, Env, Vec, U256,
};

use codec::decode_rate_batch;
use lz::{EndpointV2Client, Origin, PriceData, PriceFeedClient, Sep40Asset};

/// SEP-40 output precision (8 decimals, matching RedStone Mainnet).
pub const ORACLE_DECIMALS: u32 = 8;
pub const MAX_RING_SAMPLES: u32 = 5;
const WAD: u128 = 1_000_000_000_000_000_000; // 1e18

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoPeer = 1,
    InvalidPeer = 2,
    InvalidPayload = 3,
    UnknownAsset = 4,
    RateOutOfBounds = 5,
    StaleTimestamp = 6,
    InvalidBounds = 7,
    InvalidTokenAddress = 8,
    InvalidDecimals = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetRateConfig {
    pub token: Address,
    pub min_rate_1e18: u128,
    pub max_rate_1e18: u128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateSample {
    pub rate_1e18: u128,
    pub timestamp: u64,
}

/// Underlying USD reference feed (e.g. RedStone Mainnet `USDC/USD`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BaseUsdOracle {
    pub oracle: Address,
    pub asset: Sep40Asset,
    pub oracle_decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Owner,
    Endpoint,
    BaseOracle,
    Peer(u32),
    AssetById(BytesN<32>),
    Samples(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateUpdated {
    #[topic]
    pub token: Address,
    #[topic]
    pub src_eid: u32,
    pub rate_1e18: u128,
    pub timestamp: u64,
    pub guid: BytesN<32>,
}

#[contract]
pub struct CrossChainRateOracle;

#[contractimpl]
impl CrossChainRateOracle {
    /// Initializes the oracle with its LayerZero `EndpointV2`, `delegate`, and
    /// base USD oracle (typically Stellar RedStone `USDC/USD`).
    pub fn __constructor(
        env: Env,
        owner: Address,
        endpoint: Address,
        delegate: Address,
        base_oracle: BaseUsdOracle,
    ) -> Result<(), Error> {
        if base_oracle.oracle_decimals > 18 {
            return Err(Error::InvalidDecimals);
        }
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Endpoint, &endpoint);
        env.storage()
            .instance()
            .set(&DataKey::BaseOracle, &base_oracle);
        EndpointV2Client::new(&env, &endpoint)
            .set_delegate(&env.current_contract_address(), &Some(delegate));
        extend_instance(&env);
        Ok(())
    }

    // ---- Admin & LayerZero Config ----

    pub fn owner(env: Env) -> Address {
        owner(&env)
    }

    pub fn endpoint(env: Env) -> Address {
        endpoint(&env)
    }

    pub fn base_oracle(env: Env) -> BaseUsdOracle {
        env.storage()
            .instance()
            .get(&DataKey::BaseOracle)
            .expect("base oracle set in constructor")
    }

    pub fn set_base_oracle(env: Env, base_oracle: BaseUsdOracle) -> Result<(), Error> {
        owner(&env).require_auth();
        if base_oracle.oracle_decimals > 18 {
            return Err(Error::InvalidDecimals);
        }
        env.storage()
            .instance()
            .set(&DataKey::BaseOracle, &base_oracle);
        extend_instance(&env);
        Ok(())
    }

    pub fn peer(env: Env, eid: u32) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::Peer(eid))
    }

    pub fn set_peer(env: Env, eid: u32, peer: Option<BytesN<32>>) {
        owner(&env).require_auth();
        match peer {
            Some(p) => env.storage().instance().set(&DataKey::Peer(eid), &p),
            None => env.storage().instance().remove(&DataKey::Peer(eid)),
        }
        extend_instance(&env);
    }

    pub fn set_delegate(env: Env, new_delegate: Option<Address>) {
        owner(&env).require_auth();
        EndpointV2Client::new(&env, &endpoint(&env))
            .set_delegate(&env.current_contract_address(), &new_delegate);
        extend_instance(&env);
    }

    /// Registers a Soroban OFT token (`C...`) and its acceptable 1e18 rate bounds.
    /// Returns the 32-byte `stellarAssetId` to configure in Base's `BaseRatePusher`.
    pub fn register_asset(
        env: Env,
        token: Address,
        min_rate_1e18: u128,
        max_rate_1e18: u128,
    ) -> Result<BytesN<32>, Error> {
        owner(&env).require_auth();
        if min_rate_1e18 == 0 || min_rate_1e18 > max_rate_1e18 {
            return Err(Error::InvalidBounds);
        }
        let asset_id = contract_id_bytes(&token)?;
        env.storage().instance().set(
            &DataKey::AssetById(asset_id.clone()),
            &AssetRateConfig {
                token,
                min_rate_1e18,
                max_rate_1e18,
            },
        );
        extend_instance(&env);
        Ok(asset_id)
    }

    pub fn asset_config(env: Env, asset_id: BytesN<32>) -> Option<AssetRateConfig> {
        env.storage().instance().get(&DataKey::AssetById(asset_id))
    }

    pub fn raw_samples(env: Env, token: Address) -> Vec<RateSample> {
        env.storage()
            .instance()
            .get(&DataKey::Samples(token))
            .unwrap_or_else(|| Vec::new(&env))
    }

    // ---- LayerZero V2 ILayerZeroReceiver ----

    pub fn allow_initialize_path(env: Env, origin: Origin) -> bool {
        matches!(
            env.storage().instance().get::<DataKey, BytesN<32>>(&DataKey::Peer(origin.src_eid)),
            Some(p) if p == origin.sender
        )
    }

    pub fn next_nonce(_env: Env, _src_eid: u32, _sender: BytesN<32>) -> u64 {
        0
    }

    /// Delivers a verified `BaseRatePusher` batch after clearing the packet on `EndpointV2`.
    pub fn lz_receive(
        env: Env,
        _executor: Address,
        origin: Origin,
        guid: BytesN<32>,
        message: Bytes,
        _extra_data: Bytes,
        _value: i128,
    ) -> Result<(), Error> {
        let expected_peer: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Peer(origin.src_eid))
            .ok_or(Error::NoPeer)?;
        if expected_peer != origin.sender {
            return Err(Error::InvalidPeer);
        }

        let this = env.current_contract_address();
        EndpointV2Client::new(&env, &endpoint(&env)).clear(&this, &origin, &this, &guid, &message);

        let batch = decode_rate_batch(&env, &message).ok_or(Error::InvalidPayload)?;
        for entry in batch.entries.iter() {
            let cfg: AssetRateConfig = env
                .storage()
                .instance()
                .get(&DataKey::AssetById(entry.asset_id))
                .ok_or(Error::UnknownAsset)?;

            if entry.rate_1e18 < cfg.min_rate_1e18 || entry.rate_1e18 > cfg.max_rate_1e18 {
                return Err(Error::RateOutOfBounds);
            }

            let mut samples: Vec<RateSample> = env
                .storage()
                .instance()
                .get(&DataKey::Samples(cfg.token.clone()))
                .unwrap_or_else(|| Vec::new(&env));

            if let Some(newest) = samples.get(0) {
                if batch.timestamp < newest.timestamp {
                    return Err(Error::StaleTimestamp);
                }
                if batch.timestamp == newest.timestamp {
                    continue;
                }
            }

            let mut updated = Vec::new(&env);
            updated.push_back(RateSample {
                rate_1e18: entry.rate_1e18,
                timestamp: batch.timestamp,
            });
            let keep = samples.len().min(MAX_RING_SAMPLES - 1);
            for i in 0..keep {
                updated.push_back(samples.get_unchecked(i));
            }
            samples = updated;
            env.storage()
                .instance()
                .set(&DataKey::Samples(cfg.token.clone()), &samples);

            RateUpdated {
                token: cfg.token,
                src_eid: origin.src_eid,
                rate_1e18: entry.rate_1e18,
                timestamp: batch.timestamp,
                guid: guid.clone(),
            }
            .publish(&env);
        }

        extend_instance(&env);
        Ok(())
    }

    // ---- SEP-40 PriceFeed Interface (consumed directly by ElasticVault) ----

    pub fn decimals(_env: Env) -> u32 {
        ORACLE_DECIMALS
    }

    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        let Sep40Asset::Stellar(token) = asset else {
            return None;
        };
        let samples: Vec<RateSample> = env.storage().instance().get(&DataKey::Samples(token))?;
        let newest = samples.get(0)?;
        let (usdc_price_8, usdc_ts) = read_base_usd_8(&env)?;
        compose_price(&env, &newest, usdc_price_8, usdc_ts)
    }

    pub fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let Sep40Asset::Stellar(token) = asset else {
            return None;
        };
        let samples: Vec<RateSample> = env.storage().instance().get(&DataKey::Samples(token))?;
        if samples.is_empty() {
            return None;
        }
        let (usdc_price_8, usdc_ts) = read_base_usd_8(&env)?;
        let count = samples.len().min(records);
        let mut out = Vec::new(&env);
        for i in 0..count {
            let composed = compose_price(&env, &samples.get_unchecked(i), usdc_price_8, usdc_ts)?;
            out.push_back(composed);
        }
        Some(out)
    }
}

fn read_base_usd_8(env: &Env) -> Option<(u128, u64)> {
    let base: BaseUsdOracle = env.storage().instance().get(&DataKey::BaseOracle)?;
    let sample = PriceFeedClient::new(env, &base.oracle)
        .try_lastprice(&base.asset)
        .ok()?
        .ok()??;
    if sample.price <= 0 {
        return None;
    }
    let raw = u128::try_from(sample.price).ok()?;
    let scaled = scale_to_decimals(raw, base.oracle_decimals, ORACLE_DECIMALS)?;
    (scaled > 0).then_some((scaled, sample.timestamp))
}

fn compose_price(
    env: &Env,
    sample: &RateSample,
    usdc_price_8: u128,
    usdc_ts: u64,
) -> Option<PriceData> {
    let num = U256::from_u128(env, sample.rate_1e18).mul(&U256::from_u128(env, usdc_price_8));
    let usd_8 = num.div(&U256::from_u128(env, WAD)).to_u128()?;
    let price = i128::try_from(usd_8).ok()?;
    if price <= 0 {
        return None;
    }
    Some(PriceData {
        price,
        timestamp: sample.timestamp.min(usdc_ts),
    })
}

fn scale_to_decimals(value: u128, from: u32, to: u32) -> Option<u128> {
    if from == to {
        return Some(value);
    }
    if from < to {
        let factor = 10u128.checked_pow(to - from)?;
        value.checked_mul(factor)
    } else {
        let factor = 10u128.checked_pow(from - to)?;
        Some(value / factor)
    }
}

fn contract_id_bytes(addr: &Address) -> Result<BytesN<32>, Error> {
    match addr.to_payload() {
        Some(AddressPayload::ContractIdHash(b)) => Ok(b),
        _ => Err(Error::InvalidTokenAddress),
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

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}
