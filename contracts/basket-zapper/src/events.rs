use soroban_sdk::{contractevent, Address, Vec};

use crate::Target;

#[contractevent]
pub struct ZapIn {
    #[topic]
    pub user: Address,
    pub target: Target,
    pub usdc_spent: i128,
    pub eusd_shares: i128,
    pub target_out: i128,
    pub usdc_per_leg: Vec<i128>,
}

#[contractevent]
pub struct ZapOut {
    #[topic]
    pub user: Address,
    pub source: Target,
    pub source_in: i128,
    pub eusd_shares: i128,
    pub usdc_out: i128,
    pub usdc_per_leg: Vec<i128>,
}

#[contractevent]
pub struct RoutesUpdated {
    #[topic]
    pub admin: Address,
    pub count: u32,
}

#[contractevent]
pub struct PausedChanged {
    #[topic]
    pub admin: Address,
    pub paused: bool,
}

#[contractevent]
pub struct TrancheVaultSet {
    #[topic]
    pub admin: Address,
    pub tranche_vault: Address,
    pub xbasket: Address,
}
