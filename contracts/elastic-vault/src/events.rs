//! SEP-41 events plus the vault's own share-, rebase- and breaker-level events.

use soroban_sdk::{contractevent, Address, Env, MuxedAddress, Vec};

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

// ---- Shares and collateral ----

#[contractevent]
pub struct Initialized {
    #[topic]
    pub admin: Address,
    pub nav_usd: i128,
    pub locked_seed_shares: i128,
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
pub struct MintShares {
    #[topic]
    pub user: Address,
    pub shares: i128,
    pub amounts_in: Vec<i128>,
}

#[contractevent]
pub struct RedeemShares {
    #[topic]
    pub user: Address,
    #[topic]
    pub to: Address,
    pub shares: i128,
    pub amounts_out: Vec<i128>,
}

/// A redemption leg could not be delivered and is now withdrawable via `claim`.
#[contractevent]
pub struct ClaimCreated {
    #[topic]
    pub user: Address,
    #[topic]
    pub asset: Address,
    pub amount: i128,
}

#[contractevent]
pub struct ClaimPaid {
    #[topic]
    pub user: Address,
    #[topic]
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
}

// ---- Valuation ----

#[contractevent]
pub struct Rebase {
    pub old_nav_usd: i128,
    pub new_nav_usd: i128,
    pub total_shares: i128,
    /// True when at least one stale feed carried its last accepted price forward.
    pub partial: bool,
}

#[contractevent]
pub struct CircuitBreakerTripped {
    pub accepted_nav_usd: i128,
    /// `i128::MAX` when the actual NAV does not fit.
    pub pending_nav_usd: i128,
    pub tripped_at: u64,
}

// ---- Admin ----

#[contractevent]
pub struct MintPausedSet {
    pub paused: bool,
}

#[contractevent]
pub struct AssetOracleUpdated {
    #[topic]
    pub asset: Address,
    pub oracle: Address,
}
