//! SEP-41 events for sUSD plus the vault's own tranche- and epoch-level events.

use soroban_sdk::{contractevent, Address, Env, MuxedAddress};

// ---- SEP-41 ----

#[contractevent(topics = ["transfer"], data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["transfer"])]
pub struct MuxedTransfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub to_muxed_id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["approve"], data_format = "vec")]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contractevent(topics = ["mint"], data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["burn"], data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

pub fn transfer(env: &Env, from: &Address, to: &MuxedAddress, amount: i128) {
    let from = from.clone();
    match to.id() {
        Some(to_muxed_id) => MuxedTransfer {
            from,
            to: to.address(),
            to_muxed_id,
            amount,
        }
        .publish(env),
        None => Transfer {
            from,
            to: to.address(),
            amount,
        }
        .publish(env),
    }
}

// ---- Tranches ----

#[contractevent]
pub struct Initialized {
    #[topic]
    pub admin: Address,
    pub senior_nav_usd: i128,
    pub junior_nav_usd: i128,
    pub locked_senior_shares: i128,
    pub locked_junior_shares: i128,
    pub hwm_rate: i128,
}

#[contractevent]
pub struct TransferShares {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub shares: i128,
    pub amount: i128,
}

#[contractevent]
pub struct MintSenior {
    #[topic]
    pub user: Address,
    pub weusd_in: i128,
    pub deposit_usd: i128,
    pub shares: i128,
}

#[contractevent]
pub struct RedeemSenior {
    #[topic]
    pub user: Address,
    #[topic]
    pub to: Address,
    pub shares: i128,
    pub usd_owed: i128,
    pub weusd_out: i128,
}

#[contractevent]
pub struct MintJunior {
    #[topic]
    pub user: Address,
    pub weusd_in: i128,
    pub deposit_usd: i128,
    pub xbasket: i128,
}

#[contractevent]
pub struct RedeemJunior {
    #[topic]
    pub user: Address,
    #[topic]
    pub to: Address,
    pub xbasket: i128,
    pub usd_owed: i128,
    pub weusd_out: i128,
}

// ---- Epochs ----

#[contractevent]
pub struct SeniorRebase {
    pub old_senior_nav_usd: i128,
    pub new_senior_nav_usd: i128,
    pub total_senior_shares: i128,
    pub hwm_rate: i128,
}

/// Senior NAV did not change; junior absorbed any drawdown.
#[contractevent]
pub struct EpochBuffered {
    pub senior_nav_usd: i128,
    pub junior_nav_usd: i128,
    pub weusd_rate: i128,
    pub hwm_rate: i128,
}

/// Collateral is worth less than sUSD is owed, so every sUSD is worth the same
/// fraction of its claim.
#[contractevent]
pub struct SeniorShortfall {
    pub senior_nav_usd: i128,
    pub eff_senior_nav_usd: i128,
}
