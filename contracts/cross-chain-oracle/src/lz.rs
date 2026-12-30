//! Exact LayerZero V2 Soroban `EndpointV2` receiver interface and SEP-40 feed types.

use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Origin {
    pub nonce: u64,
    pub sender: BytesN<32>,
    pub src_eid: u32,
}

#[contractclient(name = "EndpointV2Client")]
pub trait EndpointV2Interface {
    fn set_delegate(env: Env, oapp: Address, new_delegate: Option<Address>);
    fn clear(
        env: Env,
        caller: Address,
        origin: Origin,
        receiver: Address,
        guid: BytesN<32>,
        message: Bytes,
    );
}

/// SEP-40 asset identifier matching `elastic-vault::oracle::Sep40Asset`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price sample matching `elastic-vault::oracle::PriceData`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeed {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>>;
}
