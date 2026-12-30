#![no_std]
//! eUSD: a constant-$1 rebasing SEP-41 token over a multi-asset vault.
//!
//! One ledger is authoritative: `shares`. A holder's eUSD balance is
//! `floor(shares * NAV / total_shares)`. Minting and redeeming exchange shares
//! for the exact proportional mix of collateral and never consult an oracle;
//! prices only move the displayed NAV (see [`oracle`]).

mod errors;
mod events;
mod math;
mod oracle;
mod storage;

#[cfg(test)]
#[macro_use]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error,
    token::{TokenClient, TokenInterface},
    Address, Env, MuxedAddress, String, Vec,
};
use stellar_tokens::fungible::Base as OzAllowance;

pub use errors::Error;
pub use oracle::{
    PriceData, PriceFeed, PriceFeedClient, Sep40Asset, SyncOutcome, CONFIRM_DELAY_SECS,
    CONFIRM_TOLERANCE_BPS, MAX_AGG_DELTA_BPS, PENDING_EXPIRY_SECS,
};
pub use storage::{AssetConfig, PendingSnapshot, Snapshot, ValuationStatus};

pub const MAX_BASKET_ASSETS: u32 = 8;
/// $100 in 7-decimal USD.
pub const MIN_SEED_USD: i128 = 1_000_000_000;
/// Shares minted per 7-decimal USD stroop of seed NAV (13 share decimals).
pub const SHARES_PER_SEED_STROOP: i128 = 1_000_000;

const MIN_TOKEN_DECIMALS: u32 = 6;
const MAX_TOKEN_DECIMALS: u32 = 18;
const MAX_ORACLE_DECIMALS: u32 = 18;

/// One asset's live position, as reported by `basket_state`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetState {
    pub token: Address,
    pub token_decimals: u32,
    /// Raw units backing eUSD: vault balance minus `reserved_claims`.
    pub pool_balance: i128,
    pub reserved_claims: i128,
    /// Accepted price, 7-decimal USD.
    pub price_usd: i128,
    pub price_obs_ts: u64,
    /// `i128::MAX` when the actual value does not fit.
    pub value_usd: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SnapshotInfo {
    pub status: ValuationStatus,
    pub nav_usd: i128,
    pub accepted: Snapshot,
    /// Oldest observation in the accepted snapshot, unix seconds.
    pub min_obs_ts: u64,
}

#[contract]
pub struct ElasticVault;

#[contractimpl]
impl ElasticVault {
    /// Pins the admin at deployment, so nobody else can run `initialize`.
    pub fn __constructor(env: Env, admin: Address) {
        storage::set_schema_version(&env);
        storage::set_admin(&env, &admin);
    }

    /// Overrides the SEP-41 token `name` and `symbol` before `initialize`.
    ///
    /// Defaults to `"Elastic USD"` / `"eUSD"` when never called.
    pub fn set_metadata(env: Env, name: String, symbol: String) -> Result<(), Error> {
        storage::admin(&env)?.require_auth();
        if storage::is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }
        if name.is_empty() || symbol.is_empty() {
            return Err(Error::InvalidMetadata);
        }
        storage::set_metadata(&env, &name, &symbol);
        storage::extend_instance(&env);
        Ok(())
    }

    /// Seeds the vault from the admin's balances and locks the seed forever.
    ///
    /// The seed keeps `total_shares` and every pool above zero, which is what
    /// makes first-depositor inflation attacks and empty-vault branches moot.
    /// Returns the locked seed shares.
    pub fn initialize(
        env: Env,
        assets: Vec<AssetConfig>,
        seed_amounts: Vec<i128>,
    ) -> Result<i128, Error> {
        let admin = storage::admin(&env)?;
        admin.require_auth();
        if storage::is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }
        if assets.is_empty() || assets.len() > MAX_BASKET_ASSETS {
            return Err(Error::InvalidBasketSize);
        }
        require_len(&seed_amounts, assets.len())?;
        for (index, asset) in assets.iter().enumerate() {
            validate_asset(&env, &asset)?;
            let earlier = assets.slice(..index as u32);
            if earlier.iter().any(|other| other.token == asset.token) {
                return Err(Error::DuplicateAsset);
            }
        }

        let vault = env.current_contract_address();
        let mut quantities = Vec::new(&env);
        let mut reserved = Vec::new(&env);
        for (asset, amount) in assets.iter().zip(seed_amounts.iter()) {
            require_positive(amount)?;
            let before = TokenClient::new(&env, &asset.token).balance(&vault);
            pull_exact(&env, &asset.token, &admin, amount, before)?;
            quantities.push_back(math::add(before, amount)?);
            reserved.push_back(0);
        }

        let snapshot = oracle::initial_snapshot(&env, &assets)?;
        let nav = oracle::basket_nav(&env, &assets, &quantities, &snapshot.prices)?;
        if nav < MIN_SEED_USD {
            return Err(Error::SeedTooSmall);
        }
        let seed_shares = nav
            .checked_mul(SHARES_PER_SEED_STROOP)
            .ok_or(Error::MathOverflow)?;

        storage::set_assets(&env, &assets);
        storage::set_reserved_claims(&env, &reserved);
        storage::set_accepted(&env, &snapshot);
        storage::set_nav(&env, nav);
        storage::set_status(&env, ValuationStatus::Live);
        storage::set_locked_seed_shares(&env, seed_shares);
        storage::set_total_shares(&env, seed_shares);
        storage::extend_instance(&env);

        events::Initialized {
            admin,
            nav_usd: nav,
            locked_seed_shares: seed_shares,
        }
        .publish(&env);
        Ok(seed_shares)
    }

    // ---- Mint and redeem ----

    /// Mints exactly `shares_out`, pulling `ceil(pool_i * shares_out / total)`
    /// of every asset from `user`. Returns the amounts pulled.
    pub fn mint_shares(
        env: Env,
        user: Address,
        shares_out: i128,
        max_in: Vec<i128>,
    ) -> Result<Vec<i128>, Error> {
        user.require_auth();
        if storage::mint_paused(&env) {
            return Err(Error::MintPaused);
        }
        let mut pool = Pool::load(&env)?;
        require_len(&max_in, pool.assets.len())?;
        let amounts_in = pool.amounts_in(&env, shares_out)?;
        for (amount, limit) in amounts_in.iter().zip(max_in.iter()) {
            if amount > limit {
                return Err(Error::MaxInExceeded);
            }
        }

        for (index, amount) in amounts_in.iter().enumerate() {
            let index = index as u32;
            let token = pool.assets.get_unchecked(index).token;
            let quantity = pool.quantities.get_unchecked(index);
            let balance_before = math::add(quantity, pool.reserved.get_unchecked(index))?;
            pull_exact(&env, &token, &user, amount, balance_before)?;
            pool.quantities.set(index, math::add(quantity, amount)?);
        }

        let total_shares = math::add(pool.total_shares, shares_out)?;
        let user_shares = math::add(storage::shares(&env, &user), shares_out)?;
        let nav = pool.nav(&env)?;
        storage::set_shares(&env, &user, user_shares);
        storage::set_total_shares(&env, total_shares);
        storage::set_nav(&env, nav);
        storage::extend_instance(&env);

        events::Mint {
            to: user.clone(),
            amount: math::mul_div_floor(&env, shares_out, nav, total_shares)?,
        }
        .publish(&env);
        events::MintShares {
            user,
            shares: shares_out,
            amounts_in: amounts_in.clone(),
        }
        .publish(&env);
        Ok(amounts_in)
    }

    /// Burns `shares_in` for `floor(pool_i * shares_in / total)` of every asset.
    ///
    /// Always open: ignores the mint pause, the breaker, and every oracle, and
    /// does not need NAV to be representable. A leg whose transfer fails becomes
    /// a `claim` for `to` instead of blocking the others. Returns the amounts
    /// owed, whether delivered or claimable.
    pub fn redeem_shares(
        env: Env,
        user: Address,
        shares_in: i128,
        to: Address,
        min_out: Vec<i128>,
    ) -> Result<Vec<i128>, Error> {
        user.require_auth();
        redeem(&env, user, shares_in, to, min_out)
    }

    /// Redeems a nominal eUSD amount. The full balance redeems every share.
    pub fn redeem_amount(
        env: Env,
        user: Address,
        amount: i128,
        to: Address,
        min_out: Vec<i128>,
    ) -> Result<Vec<i128>, Error> {
        user.require_auth();
        let shares = shares_to_debit(&env, &user, amount)?;
        redeem(&env, user, shares, to, min_out)
    }

    pub fn redeem_all(
        env: Env,
        user: Address,
        to: Address,
        min_out: Vec<i128>,
    ) -> Result<Vec<i128>, Error> {
        user.require_auth();
        let shares = storage::shares(&env, &user);
        redeem(&env, user, shares, to, min_out)
    }

    /// Withdraws `user`'s undelivered redemption proceeds in `asset`.
    pub fn claim(env: Env, user: Address, asset: Address, to: Address) -> Result<i128, Error> {
        user.require_auth();
        require_not_vault(&env, &to)?;
        let index = asset_index(&storage::assets(&env)?, &asset)?;
        let amount = storage::claim(&env, &user, &asset);
        if amount == 0 {
            return Err(Error::NoClaim);
        }

        let mut reserved = storage::reserved_claims(&env)?;
        reserved.set(index, math::sub(reserved.get_unchecked(index), amount)?);
        storage::set_reserved_claims(&env, &reserved);
        storage::set_claim(&env, &user, &asset, 0);
        storage::extend_instance(&env);

        TokenClient::new(&env, &asset).transfer(&env.current_contract_address(), &to, &amount);
        events::ClaimPaid {
            user,
            asset,
            to,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn preview_mint_shares(env: Env, shares_out: i128) -> Result<Vec<i128>, Error> {
        Pool::load(&env)?.amounts_in(&env, shares_out)
    }

    pub fn preview_redeem_shares(env: Env, shares_in: i128) -> Result<Vec<i128>, Error> {
        Pool::load(&env)?.amounts_out(&env, shares_in)
    }

    // ---- Shares ----

    /// Moves an exact share count, unaffected by rounding or rebases.
    pub fn transfer_shares(
        env: Env,
        from: Address,
        to: Address,
        shares: i128,
    ) -> Result<(), Error> {
        from.require_auth();
        move_shares_exact(&env, from, to, shares)
    }

    /// Returns the number of shares moved.
    pub fn transfer_all_shares(env: Env, from: Address, to: Address) -> Result<i128, Error> {
        from.require_auth();
        let shares = storage::shares(&env, &from);
        move_shares_exact(&env, from, to, shares)?;
        Ok(shares)
    }

    pub fn shares_of(env: Env, user: Address) -> i128 {
        storage::shares(&env, &user)
    }

    /// Includes the locked seed.
    pub fn total_shares(env: Env) -> Result<i128, Error> {
        storage::total_shares(&env)
    }

    pub fn locked_seed_shares(env: Env) -> i128 {
        storage::locked_seed_shares(&env)
    }

    /// Nominal eUSD value of `shares`, rounded down.
    pub fn assets_from_shares(env: Env, shares: i128) -> Result<i128, Error> {
        require_non_negative(shares)?;
        assets_from_shares(&env, shares)
    }

    /// Shares worth at most `amount` of nominal eUSD, rounded down.
    pub fn shares_from_assets(env: Env, amount: i128) -> Result<i128, Error> {
        require_non_negative(amount)?;
        let nav = storage::nav(&env)?;
        if nav == 0 {
            return Err(Error::ZeroNav);
        }
        math::mul_div_floor(&env, amount, storage::total_shares(&env)?, nav)
    }

    // ---- Valuation ----

    /// Permissionless. Re-reads every feed and rebases, or trips the breaker.
    ///
    /// A trip is a successful call returning [`SyncOutcome::Tripped`]; reverting
    /// would discard the pending snapshot along with everything else.
    pub fn sync_rebase(env: Env) -> Result<SyncOutcome, Error> {
        let pool = Pool::load(&env)?;
        let outcome = oracle::sync(&env, &pool.assets, &pool.quantities)?;
        storage::extend_instance(&env);
        Ok(outcome)
    }

    /// 7-decimal USD NAV, which is also the eUSD supply (locked seed included).
    pub fn total_supply(env: Env) -> Result<i128, Error> {
        storage::nav(&env)
    }

    pub fn valuation_status(env: Env) -> Result<ValuationStatus, Error> {
        storage::status(&env)
    }

    pub fn snapshot_info(env: Env) -> Result<SnapshotInfo, Error> {
        let accepted = storage::accepted(&env)?;
        Ok(SnapshotInfo {
            status: storage::status(&env)?,
            nav_usd: storage::nav(&env)?,
            min_obs_ts: oldest_observation(&accepted),
            accepted,
        })
    }

    /// The reading awaiting confirmation while the breaker is tripped. `None` if
    /// a redemption froze the valuation or the admin replaced the oracle.
    pub fn pending_snapshot(env: Env) -> Option<PendingSnapshot> {
        storage::pending(&env)
    }

    /// Oldest observation behind the current valuation, unix seconds.
    pub fn snapshot_min_obs_ts(env: Env) -> Result<u64, Error> {
        Ok(oldest_observation(&storage::accepted(&env)?))
    }

    /// Live pool balances, valued at the accepted prices.
    pub fn basket_state(env: Env) -> Result<Vec<AssetState>, Error> {
        let pool = Pool::load(&env)?;
        let accepted = storage::accepted(&env)?;
        let mut states = Vec::new(&env);
        for (index, asset) in pool.assets.iter().enumerate() {
            let index = index as u32;
            let pool_balance = pool.quantities.get_unchecked(index);
            let price_usd = accepted.prices.get_unchecked(index);
            states.push_back(AssetState {
                token: asset.token,
                token_decimals: asset.token_decimals,
                pool_balance,
                reserved_claims: pool.reserved.get_unchecked(index),
                price_usd,
                price_obs_ts: accepted.obs_ts.get_unchecked(index),
                value_usd: match math::usd_value(
                    &env,
                    pool_balance,
                    price_usd,
                    asset.token_decimals,
                ) {
                    Err(Error::MathOverflow) => i128::MAX,
                    value => value?,
                },
            });
        }
        Ok(states)
    }

    pub fn asset_configs(env: Env) -> Result<Vec<AssetConfig>, Error> {
        storage::assets(&env)
    }

    pub fn claim_of(env: Env, user: Address, asset: Address) -> i128 {
        storage::claim(&env, &user, &asset)
    }

    // ---- Admin ----

    pub fn admin(env: Env) -> Result<Address, Error> {
        storage::admin(&env)
    }

    pub fn mint_paused(env: Env) -> bool {
        storage::mint_paused(&env)
    }

    pub fn schema_version(env: Env) -> u32 {
        storage::schema_version(&env)
    }

    /// Pauses or resumes minting. Redemptions and claims cannot be paused.
    pub fn set_mint_paused(env: Env, paused: bool) -> Result<(), Error> {
        storage::admin(&env)?.require_auth();
        storage::set_mint_paused(&env, paused);
        storage::extend_instance(&env);
        events::MintPausedSet { paused }.publish(&env);
        Ok(())
    }

    /// Replaces the oracle settings of the basket asset `config.token`.
    ///
    /// Drops any pending snapshot, since the old feed may have caused it. The
    /// next sync still checks the new feed against the last accepted price.
    pub fn update_asset_oracle(env: Env, config: AssetConfig) -> Result<(), Error> {
        storage::admin(&env)?.require_auth();
        let mut assets = storage::assets(&env)?;
        let index = asset_index(&assets, &config.token)?;
        validate_asset(&env, &config)?;
        events::AssetOracleUpdated {
            asset: config.token.clone(),
            oracle: config.oracle.clone(),
        }
        .publish(&env);
        assets.set(index, config);
        storage::set_assets(&env, &assets);
        storage::clear_pending(&env);
        storage::extend_instance(&env);
        Ok(())
    }

    /// Commits the pending snapshot the admin reviewed, identified by its NAV.
    /// Returns the new live NAV.
    pub fn confirm_pending_snapshot(env: Env, expected_nav: i128) -> Result<i128, Error> {
        storage::admin(&env)?.require_auth();
        let pool = Pool::load(&env)?;
        let nav = oracle::confirm_pending(&env, &pool.assets, &pool.quantities, expected_nav)?;
        storage::extend_instance(&env);
        Ok(nav)
    }
}

/// SEP-41 over the share ledger. Amounts are nominal eUSD.
#[contractimpl]
impl TokenInterface for ElasticVault {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        OzAllowance::allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        OzAllowance::set_allowance(&env, &from, &spender, amount, live_until_ledger);
        events::Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        balance(&env, &id).unwrap_or_else(|error| panic_with_error!(&env, error))
    }

    /// Sending the full displayed balance moves every share, leaving no dust.
    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        transfer_amount(&env, &from, &to, amount)
            .unwrap_or_else(|error| panic_with_error!(&env, error));
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        OzAllowance::spend_allowance(&env, &from, &spender, amount);
        transfer_amount(&env, &from, &to.into(), amount)
            .unwrap_or_else(|error| panic_with_error!(&env, error));
    }

    /// Disabled: would destroy shares without paying out collateral.
    fn burn(env: Env, _from: Address, _amount: i128) {
        panic_with_error!(&env, Error::UseRedeem);
    }

    /// Disabled: would destroy shares without paying out collateral.
    fn burn_from(env: Env, _spender: Address, _from: Address, _amount: i128) {
        panic_with_error!(&env, Error::UseRedeem);
    }

    fn decimals(_env: Env) -> u32 {
        math::USD_DECIMALS
    }

    fn name(env: Env) -> String {
        storage::token_name(&env)
    }

    fn symbol(env: Env) -> String {
        storage::token_symbol(&env)
    }
}

/// The basket with its live quantities, read once per call.
struct Pool {
    assets: Vec<AssetConfig>,
    /// Vault balance minus reserved claims, per asset.
    quantities: Vec<i128>,
    reserved: Vec<i128>,
    total_shares: i128,
}

impl Pool {
    fn load(env: &Env) -> Result<Self, Error> {
        let assets = storage::assets(env)?;
        let reserved = storage::reserved_claims(env)?;
        let vault = env.current_contract_address();
        let mut quantities = Vec::new(env);
        for (asset, reserved) in assets.iter().zip(reserved.iter()) {
            let balance = TokenClient::new(env, &asset.token).balance(&vault);
            // An issuer clawback can reach into funds reserved for claims.
            quantities.push_back(math::sub(balance, reserved)?.max(0));
        }
        Ok(Self {
            assets,
            quantities,
            reserved,
            total_shares: storage::total_shares(env)?,
        })
    }

    fn amounts_in(&self, env: &Env, shares: i128) -> Result<Vec<i128>, Error> {
        require_positive(shares)?;
        let mut amounts = Vec::new(env);
        for quantity in self.quantities.iter() {
            if quantity == 0 {
                return Err(Error::EmptyPool);
            }
            amounts.push_back(math::mul_div_ceil(
                env,
                quantity,
                shares,
                self.total_shares,
            )?);
        }
        Ok(amounts)
    }

    fn amounts_out(&self, env: &Env, shares: i128) -> Result<Vec<i128>, Error> {
        require_positive(shares)?;
        let mut amounts = Vec::new(env);
        for quantity in self.quantities.iter() {
            amounts.push_back(math::mul_div_floor(
                env,
                quantity,
                shares,
                self.total_shares,
            )?);
        }
        Ok(amounts)
    }

    /// NAV of the current quantities at the accepted prices.
    fn nav(&self, env: &Env) -> Result<i128, Error> {
        let prices = storage::accepted(env)?.prices;
        oracle::basket_nav(env, &self.assets, &self.quantities, &prices)
    }
}

/// The caller must already have authorized `user`.
fn redeem(
    env: &Env,
    user: Address,
    shares: i128,
    to: Address,
    min_out: Vec<i128>,
) -> Result<Vec<i128>, Error> {
    require_positive(shares)?;
    require_not_vault(env, &to)?;
    let owned = storage::shares(env, &user);
    if shares > owned {
        return Err(Error::InsufficientShares);
    }
    let mut pool = Pool::load(env)?;
    require_len(&min_out, pool.assets.len())?;
    let amounts_out = pool.amounts_out(env, shares)?;
    for (amount, minimum) in amounts_out.iter().zip(min_out.iter()) {
        require_non_negative(minimum)?;
        if amount < minimum {
            return Err(Error::MinOutNotMet);
        }
    }
    if amounts_out.iter().all(|amount| amount == 0) {
        return Err(Error::NothingToRedeem);
    }
    let nominal = assets_from_shares(env, shares)?;

    // All accounting settles before any external transfer. NAV does not depend
    // on delivery: an undelivered leg leaves the pool for `reserved_claims`.
    for (index, amount) in amounts_out.iter().enumerate() {
        let index = index as u32;
        let remaining = math::sub(pool.quantities.get_unchecked(index), amount)?;
        pool.quantities.set(index, remaining);
    }
    storage::set_shares(env, &user, math::sub(owned, shares)?);
    storage::set_total_shares(env, math::sub(pool.total_shares, shares)?);
    // An issuer can credit the vault with so much of its asset that NAV no longer
    // fits in an `i128`. That must not block exits, so the value per share
    // freezes instead, rounded in favor of the shares that remain.
    match pool.nav(env) {
        Err(Error::MathOverflow) => {
            storage::set_nav(env, math::sub(storage::nav(env)?, nominal)?);
            oracle::freeze(env)?;
        }
        nav => storage::set_nav(env, nav?),
    }
    storage::extend_instance(env);

    let vault = env.current_contract_address();
    let mut any_undelivered = false;
    for (index, amount) in amounts_out.iter().enumerate() {
        if amount == 0 {
            continue;
        }
        let index = index as u32;
        let asset = pool.assets.get_unchecked(index).token;
        let delivery = TokenClient::new(env, &asset).try_transfer(&vault, &to, &amount);
        if delivery.is_err() {
            let owed = math::add(storage::claim(env, &to, &asset), amount)?;
            storage::set_claim(env, &to, &asset, owed);
            let reserved = math::add(pool.reserved.get_unchecked(index), amount)?;
            pool.reserved.set(index, reserved);
            any_undelivered = true;
            events::ClaimCreated {
                user: to.clone(),
                asset,
                amount,
            }
            .publish(env);
        }
    }
    if any_undelivered {
        storage::set_reserved_claims(env, &pool.reserved);
    }

    events::Burn {
        from: user.clone(),
        amount: nominal,
    }
    .publish(env);
    events::RedeemShares {
        user,
        to,
        shares,
        amounts_out: amounts_out.clone(),
    }
    .publish(env);
    Ok(amounts_out)
}

/// Pulls `amount` and requires the vault to be credited with exactly that much.
fn pull_exact(
    env: &Env,
    token: &Address,
    from: &Address,
    amount: i128,
    balance_before: i128,
) -> Result<(), Error> {
    let vault = env.current_contract_address();
    let token = TokenClient::new(env, token);
    token.transfer(from, &vault, &amount);
    if math::sub(token.balance(&vault), balance_before)? != amount {
        return Err(Error::TransferMismatch);
    }
    Ok(())
}

fn assets_from_shares(env: &Env, shares: i128) -> Result<i128, Error> {
    math::mul_div_floor(env, shares, storage::nav(env)?, storage::total_shares(env)?)
}

fn balance(env: &Env, user: &Address) -> Result<i128, Error> {
    match storage::shares(env, user) {
        0 => Ok(0),
        shares => assets_from_shares(env, shares),
    }
}

/// Shares to take from `owner` for a nominal `amount`: all of them when `amount`
/// is the full displayed balance, otherwise rounded up against the owner.
fn shares_to_debit(env: &Env, owner: &Address, amount: i128) -> Result<i128, Error> {
    require_positive(amount)?;
    let nav = storage::nav(env)?;
    if nav == 0 {
        return Err(Error::ZeroNav);
    }
    let owned = storage::shares(env, owner);
    let displayed = assets_from_shares(env, owned)?;
    if amount > displayed {
        Err(Error::InsufficientBalance)
    } else if amount == displayed {
        Ok(owned)
    } else {
        math::mul_div_ceil(env, amount, storage::total_shares(env)?, nav)
    }
}

fn transfer_amount(
    env: &Env,
    from: &Address,
    to: &MuxedAddress,
    amount: i128,
) -> Result<(), Error> {
    let shares = shares_to_debit(env, from, amount)?;
    move_shares(env, from, to, shares, amount)
}

fn move_shares_exact(env: &Env, from: Address, to: Address, shares: i128) -> Result<(), Error> {
    require_positive(shares)?;
    let amount = assets_from_shares(env, shares)?;
    move_shares(env, &from, &to.into(), shares, amount)
}

/// Moves shares and emits both transfer events. A self-transfer is validated
/// and reported like any other but leaves the ledger untouched.
fn move_shares(
    env: &Env,
    from: &Address,
    to: &MuxedAddress,
    shares: i128,
    amount: i128,
) -> Result<(), Error> {
    let recipient = to.address();
    require_not_vault(env, &recipient)?;
    let owned = storage::shares(env, from);
    if shares > owned {
        return Err(Error::InsufficientShares);
    }
    if *from != recipient {
        let received = math::add(storage::shares(env, &recipient), shares)?;
        storage::set_shares(env, from, math::sub(owned, shares)?);
        storage::set_shares(env, &recipient, received);
    }
    storage::extend_instance(env);

    events::transfer(env, from, to, amount);
    events::TransferShares {
        from: from.clone(),
        to: recipient,
        shares,
        amount,
    }
    .publish(env);
    Ok(())
}

fn validate_asset(env: &Env, asset: &AssetConfig) -> Result<(), Error> {
    let valid = (MIN_TOKEN_DECIMALS..=MAX_TOKEN_DECIMALS).contains(&asset.token_decimals)
        && asset.token != env.current_contract_address()
        && asset.oracle_decimals <= MAX_ORACLE_DECIMALS
        && asset.max_staleness_secs > 0
        && asset.max_deviation_bps > 0
        && asset.min_price_usd > 0
        && asset.min_price_usd <= asset.max_price_usd;
    // Mis-declared decimals would misprice the asset by powers of ten.
    if valid
        && TokenClient::new(env, &asset.token).decimals() == asset.token_decimals
        && PriceFeedClient::new(env, &asset.oracle).decimals() == asset.oracle_decimals
    {
        Ok(())
    } else {
        Err(Error::InvalidAssetConfig)
    }
}

fn asset_index(assets: &Vec<AssetConfig>, token: &Address) -> Result<u32, Error> {
    assets
        .iter()
        .position(|asset| asset.token == *token)
        .map(|index| index as u32)
        .ok_or(Error::UnknownAsset)
}

fn oldest_observation(snapshot: &Snapshot) -> u64 {
    snapshot.obs_ts.iter().min().unwrap_or(0)
}

fn require_positive(amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn require_non_negative(amount: i128) -> Result<(), Error> {
    if amount < 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn require_len(amounts: &Vec<i128>, expected: u32) -> Result<(), Error> {
    if amounts.len() != expected {
        return Err(Error::LengthMismatch);
    }
    Ok(())
}

/// The vault can never spend what it sends to itself.
fn require_not_vault(env: &Env, to: &Address) -> Result<(), Error> {
    if *to == env.current_contract_address() {
        return Err(Error::InvalidRecipient);
    }
    Ok(())
}
