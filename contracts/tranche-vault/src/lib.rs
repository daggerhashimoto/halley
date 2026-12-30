#![no_std]
//! Splits weUSD's price risk into two tokens: senior sUSD and junior xBASKET.
//!
//! The vault holds one asset, weUSD. sUSD is owed a fixed USD amount that only
//! epochs raise; xBASKET owns whatever collateral is left, so it takes every
//! loss first and keeps the gains sUSD is not given. sUSD loses value only once
//! junior is wiped out, and then every holder loses the same fraction at once.
//! What sUSD is owed never falls, so a recovery makes it whole before xBASKET is
//! worth anything again. Until then the vault takes no deposits.
//!
//! sUSD is this contract's own SEP-41 token. One ledger is authoritative for it:
//! `shares`. A balance is `floor(shares * senior_nav / total_shares)`.
//!
//! All prices come from eUSD's last accepted valuation. Minting, xBASKET
//! redemptions and epochs need that valuation to be `Live`. sUSD redemptions do
//! not, so its holders can always leave, at the last accepted prices; nor do
//! transfers and views. xBASKET waits because it is first in line for whatever
//! loss a pending valuation holds.
//!
//! While eUSD is `Live`, every trade first pays sUSD its part of the gains eUSD
//! has already accepted, so nobody can trade around a rebase.

mod errors;
mod events;
pub mod interfaces;
mod math;
mod storage;

#[cfg(test)]
#[macro_use]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error,
    token::{TokenClient, TokenInterface},
    Address, Env, MuxedAddress, String,
};
use stellar_tokens::fungible::Base as OzAllowance;

pub use errors::Error;
pub use interfaces::ValuationStatus;

use interfaces::{EusdClient, WeusdClient, XBasketClient};
use storage::{Config, Senior};

/// Collateral ratio that senior mints, junior redemptions and positive senior
/// rebases must leave behind.
///
/// Trades must never be allowed to leave less than a rebase needs. They could then
/// keep sUSD's gains from being paid until a fall in price cancels them.
pub const MIN_CR_BPS: u32 = 11_500;
/// Senior's part of the new gains earned on its own slice of the collateral.
pub const SENIOR_YIELD_SHARE_BPS: u32 = 6_500;
/// $50 in 7-decimal USD.
pub const MIN_SEED_SENIOR_USD: i128 = 500_000_000;
/// Shares minted per 7-decimal USD stroop of seed (13 share decimals).
pub const SHARES_PER_STROOP: i128 = 1_000_000;
/// One whole weUSD.
pub const WEUSD_UNIT: i128 = 10_000_000_000_000;

const SUSD_DECIMALS: u32 = 7;

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum EpochOutcome {
    /// New gains above the high-water mark raised every sUSD balance.
    PositiveRebase = 0,
    /// sUSD unchanged; junior absorbed whatever happened.
    Buffered = 1,
    /// Junior is gone, and sUSD is worth less than it is owed until the
    /// collateral recovers.
    Shortfall = 2,
}

/// What `sync_epoch` would do now, and the senior state it would leave.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochPreview {
    pub outcome: EpochOutcome,
    pub senior_nav_usd: i128,
    pub hwm_rate: i128,
}

/// USD figures have 7 decimals; weUSD and share counts have 13.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TrancheState {
    pub weusd_balance: i128,
    pub total_nav_usd: i128,
    /// What sUSD is owed, before capping at the collateral.
    pub senior_nav_usd: i128,
    /// What sUSD is worth: `senior_nav_usd` capped at `total_nav_usd`.
    pub eff_senior_nav_usd: i128,
    pub junior_nav_usd: i128,
    /// Includes the locked seed, as does `total_junior_shares`.
    pub total_senior_shares: i128,
    pub total_junior_shares: i128,
    /// `total_nav_usd / senior_nav_usd`; `u32::MAX` when unbounded.
    pub cr_bps: u32,
    /// `total_nav_usd / junior_nav_usd`; `u32::MAX` when unbounded.
    pub junior_leverage_bps: u32,
    pub hwm_rate: i128,
    pub current_weusd_rate: i128,
    pub last_epoch_ts: u64,
    pub underlying_status: ValuationStatus,
    /// Oldest price observation behind eUSD's valuation, unix seconds. The
    /// vault does not enforce an age limit.
    pub underlying_min_obs_ts: u64,
    /// True while eUSD is `Live` and the collateral ratio, counting gains owed to
    /// sUSD, is above 115%, which leaves room to pay those gains and then mint (or
    /// redeem) some amount, unless the room is under a stroop. Previews give exact
    /// limits.
    pub mint_senior_allowed: bool,
    pub redeem_junior_allowed: bool,
}

#[contract]
pub struct TrancheVault;

#[contractimpl]
impl TrancheVault {
    /// Pins every address for good. `xbasket` must in turn pin this vault, or
    /// `initialize` fails when it mints the junior seed.
    pub fn __constructor(env: Env, admin: Address, weusd: Address, xbasket: Address) {
        let eusd = WeusdClient::new(&env, &weusd).asset();
        storage::set_config(
            &env,
            &Config {
                admin,
                weusd,
                eusd,
                xbasket,
            },
        );
    }

    /// Overrides the senior SEP-41 token `name` and `symbol` before `initialize`.
    ///
    /// Defaults to `"Senior Elastic USD"` / `"sUSD"` when never called.
    pub fn set_metadata(env: Env, name: String, symbol: String) -> Result<(), Error> {
        storage::config(&env).admin.require_auth();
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

    /// Overrides the pinned junior token's SEP-41 `name` and `symbol` before `initialize`.
    pub fn set_junior_metadata(env: Env, name: String, symbol: String) -> Result<(), Error> {
        let config = storage::config(&env);
        config.admin.require_auth();
        if storage::is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }
        if name.is_empty() || symbol.is_empty() {
            return Err(Error::InvalidMetadata);
        }
        XBasketClient::new(&env, &config.xbasket).set_metadata(&name, &symbol);
        storage::extend_instance(&env);
        Ok(())
    }

    /// Configures senior's share of new collateral gains in basis points (`1..=10_000`)
    /// before `initialize`. Defaults to [`SENIOR_YIELD_SHARE_BPS`] (`6_500` = 65%).
    pub fn set_senior_yield_share_bps(env: Env, bps: u32) -> Result<(), Error> {
        storage::config(&env).admin.require_auth();
        if storage::is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }
        if bps == 0 || bps > math::BPS_DENOMINATOR as u32 {
            return Err(Error::InvalidYieldShare);
        }
        storage::set_senior_yield_share_bps(&env, bps);
        storage::extend_instance(&env);
        Ok(())
    }

    /// Senior's configured share of new collateral gains, in basis points.
    pub fn senior_yield_share_bps(env: Env) -> u32 {
        storage::senior_yield_share_bps(&env)
    }

    /// Seeds both tranches from the admin's weUSD and locks the seed forever.
    ///
    /// The seed keeps both share supplies above zero, which is what makes
    /// first-depositor inflation attacks and empty-tranche branches moot. The
    /// 115% check also guarantees a non-empty junior tranche. Returns the
    /// locked `(senior, junior)` shares.
    pub fn initialize(
        env: Env,
        senior_weusd: i128,
        junior_weusd: i128,
    ) -> Result<(i128, i128), Error> {
        let config = storage::config(&env);
        config.admin.require_auth();
        if storage::is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }
        require_live(&env, &config)?;
        require_positive(senior_weusd)?;
        require_positive(junior_weusd)?;

        let total_in = math::add(senior_weusd, junior_weusd)?;
        let vault = env.current_contract_address();
        let before = TokenClient::new(&env, &config.weusd).balance(&vault);
        pull_exact(&env, &config.weusd, &config.admin, total_in, before)?;

        let weusd = WeusdClient::new(&env, &config.weusd);
        let total_nav = weusd.convert_to_assets(&math::add(before, total_in)?);
        let senior_nav = math::mul_div_floor(&env, total_nav, senior_weusd, total_in)?;
        let junior_nav = math::sub(total_nav, senior_nav)?;
        if senior_nav < MIN_SEED_SENIOR_USD {
            return Err(Error::SeedTooSmall);
        }
        require_min_cr(&env, total_nav, senior_nav)?;
        let hwm_rate = weusd.convert_to_assets(&WEUSD_UNIT);
        if hwm_rate == 0 {
            return Err(Error::ZeroNav);
        }

        let senior_shares = math::mul(senior_nav, SHARES_PER_STROOP)?;
        let junior_shares = math::mul(junior_nav, SHARES_PER_STROOP)?;
        storage::set_locked_senior_shares(&env, senior_shares);
        storage::set_senior(
            &env,
            &Senior {
                nav: senior_nav,
                total_shares: senior_shares,
                hwm_rate,
                last_epoch_ts: env.ledger().timestamp(),
            },
        );
        storage::extend_instance(&env);
        // Unspendable: this contract never transfers or redeems its own xBASKET.
        XBasketClient::new(&env, &config.xbasket).mint(&vault, &junior_shares);

        events::Initialized {
            admin: config.admin,
            senior_nav_usd: senior_nav,
            junior_nav_usd: junior_nav,
            locked_senior_shares: senior_shares,
            locked_junior_shares: junior_shares,
            hwm_rate,
        }
        .publish(&env);
        Ok((senior_shares, junior_shares))
    }

    // ---- Senior: sUSD ----

    /// Deposits weUSD at its USD value for sUSD. Returns the shares minted.
    ///
    /// Closed while sUSD is owed gains that the collateral ratio is too low to pay,
    /// because new shares would take a part of them.
    pub fn mint_senior(
        env: Env,
        user: Address,
        weusd_in: i128,
        min_shares_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let mut pool = Pool::settled(&env, 0)?.record(&env);
        let quote = pool.quote_mint_senior(&env, weusd_in)?;
        let shares = quote.output;
        require_min_out(shares, min_shares_out)?;

        let user_shares = math::add(storage::shares(&env, &user), shares)?;
        pool.pull_weusd(&env, &user, weusd_in)?;
        pool.senior.nav = math::add(pool.senior.nav, quote.usd)?;
        pool.senior.total_shares = math::add(pool.senior.total_shares, shares)?;
        storage::set_senior(&env, &pool.senior);
        storage::set_shares(&env, &user, user_shares);
        storage::extend_instance(&env);

        events::Mint {
            to: user.clone(),
            amount: math::mul_div_floor(&env, shares, pool.senior.nav, pool.senior.total_shares)?,
        }
        .publish(&env);
        events::MintSenior {
            user,
            weusd_in,
            deposit_usd: quote.usd,
            shares,
        }
        .publish(&env);
        Ok(shares)
    }

    /// Burns sUSD shares for weUSD of the same USD value. Returns the weUSD paid.
    ///
    /// Never blocked by the collateral ratio, which it never lowers. If the
    /// collateral no longer covers sUSD, everyone redeems at the same discount.
    ///
    /// Never blocked by eUSD's valuation status either. While that is not `Live`,
    /// the weUSD paid is worked out at the last accepted price, so it may be worth
    /// more or less than the sUSD burned. xBASKET takes the other side. Gains not
    /// yet paid to sUSD wait for `Live` too, and leaving forgoes them.
    pub fn redeem_senior(
        env: Env,
        user: Address,
        shares_in: i128,
        to: Address,
        min_weusd_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let pool = Pool::settled_if_live(&env)?.record(&env);
        redeem_senior(&env, pool, user, shares_in, to, min_weusd_out)
    }

    /// Redeems a nominal sUSD amount. The full balance redeems every share; a
    /// balance read before a gain was paid falls short of it, so to leave
    /// completely use `redeem_senior_all`.
    pub fn redeem_senior_amount(
        env: Env,
        user: Address,
        susd_amt: i128,
        to: Address,
        min_weusd_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let pool = Pool::settled_if_live(&env)?.record(&env);
        let shares = pool.shares_to_debit(&env, &user, susd_amt)?;
        redeem_senior(&env, pool, user, shares, to, min_weusd_out)
    }

    pub fn redeem_senior_all(
        env: Env,
        user: Address,
        to: Address,
        min_weusd_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let pool = Pool::settled_if_live(&env)?.record(&env);
        let shares = storage::shares(&env, &user);
        redeem_senior(&env, pool, user, shares, to, min_weusd_out)
    }

    // ---- Junior: xBASKET ----

    /// Deposits weUSD at its USD value for xBASKET. Returns the xBASKET minted.
    ///
    /// Never blocked by the collateral ratio, which it can only improve. If that
    /// lets sUSD be paid gains it was owed, existing holders pay them, not the
    /// depositor. While the ratio stays at or below 115%, the xBASKET cannot be
    /// redeemed.
    ///
    /// It does need a junior NAV above zero: new money would otherwise be shared
    /// with holders whose claim is worth nothing. A wiped-out tranche reopens only
    /// if collateral recovers above senior NAV; failing that, deploy a fresh pool.
    pub fn mint_junior(
        env: Env,
        user: Address,
        weusd_in: i128,
        min_xbasket_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let pool = Pool::settled(&env, weusd_in)?.record(&env);
        let quote = pool.quote_mint_junior(&env, weusd_in)?;
        let xbasket = quote.output;
        require_min_out(xbasket, min_xbasket_out)?;

        pool.pull_weusd(&env, &user, weusd_in)?;
        XBasketClient::new(&env, &pool.config.xbasket).mint(&user, &xbasket);
        storage::extend_instance(&env);

        events::MintJunior {
            user,
            weusd_in,
            deposit_usd: quote.usd,
            xbasket,
        }
        .publish(&env);
        Ok(xbasket)
    }

    /// Burns xBASKET for its share of junior NAV, paid in weUSD, as long as that
    /// leaves sUSD at least 115% collateralized. Gains still owed to sUSD count as
    /// already paid in both. Returns the weUSD paid.
    pub fn redeem_junior(
        env: Env,
        user: Address,
        xbasket_in: i128,
        to: Address,
        min_weusd_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        require_not_vault(&env, &to)?;
        let pool = Pool::settled(&env, 0)?.record(&env);
        let quote = pool.quote_redeem_junior(&env, xbasket_in)?;
        let weusd_out = quote.output;
        require_min_out(weusd_out, min_weusd_out)?;

        XBasketClient::new(&env, &pool.config.xbasket).burn_by_vault(&user, &xbasket_in);
        storage::extend_instance(&env);
        pool.pay_weusd(&env, &to, weusd_out);

        events::RedeemJunior {
            user,
            to,
            xbasket: xbasket_in,
            usd_owed: quote.usd,
            weusd_out,
        }
        .publish(&env);
        Ok(weusd_out)
    }

    // ---- Epochs ----

    /// Permissionless. Shares gains above the high-water mark with sUSD, lets
    /// junior absorb a drawdown, or reports a shortfall once junior is gone.
    pub fn sync_epoch(env: Env) -> Result<EpochOutcome, Error> {
        let mut pool = Pool::load_live(&env)?;
        let rate = pool.weusd_rate(&env);
        let next = pool.next_epoch(&env, rate)?;

        let old_senior_nav_usd = pool.senior.nav;
        pool.senior.nav = next.senior_nav_usd;
        pool.senior.hwm_rate = next.hwm_rate;
        pool.senior.last_epoch_ts = env.ledger().timestamp();
        storage::set_senior(&env, &pool.senior);
        storage::extend_instance(&env);

        match next.outcome {
            EpochOutcome::PositiveRebase => events::SeniorRebase {
                old_senior_nav_usd,
                new_senior_nav_usd: next.senior_nav_usd,
                total_senior_shares: pool.senior.total_shares,
                hwm_rate: next.hwm_rate,
            }
            .publish(&env),
            EpochOutcome::Buffered => events::EpochBuffered {
                senior_nav_usd: next.senior_nav_usd,
                junior_nav_usd: pool.junior_nav(),
                weusd_rate: rate,
                hwm_rate: next.hwm_rate,
            }
            .publish(&env),
            EpochOutcome::Shortfall => events::SeniorShortfall {
                senior_nav_usd: next.senior_nav_usd,
                eff_senior_nav_usd: pool.eff_senior_nav(),
            }
            .publish(&env),
        }
        Ok(next.outcome)
    }

    // ---- Previews ----
    //
    // Each runs the same checks as the call it previews, so it fails when that
    // call would, apart from the caller's own balance and slippage limit.

    pub fn preview_mint_senior(env: Env, weusd_in: i128) -> Result<i128, Error> {
        Ok(Pool::settled(&env, 0)?
            .pool
            .quote_mint_senior(&env, weusd_in)?
            .output)
    }

    pub fn preview_redeem_senior(env: Env, shares_in: i128) -> Result<i128, Error> {
        Ok(Pool::settled_if_live(&env)?
            .pool
            .quote_redeem_senior(&env, shares_in)?
            .output)
    }

    pub fn preview_mint_junior(env: Env, weusd_in: i128) -> Result<i128, Error> {
        Ok(Pool::settled(&env, weusd_in)?
            .pool
            .quote_mint_junior(&env, weusd_in)?
            .output)
    }

    pub fn preview_redeem_junior(env: Env, xbasket_in: i128) -> Result<i128, Error> {
        Ok(Pool::settled(&env, 0)?
            .pool
            .quote_redeem_junior(&env, xbasket_in)?
            .output)
    }

    pub fn preview_sync_epoch(env: Env) -> Result<EpochPreview, Error> {
        let pool = Pool::load_live(&env)?;
        let rate = pool.weusd_rate(&env);
        pool.next_epoch(&env, rate)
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
    pub fn total_senior_shares(env: Env) -> Result<i128, Error> {
        Ok(storage::senior(&env)?.total_shares)
    }

    /// Senior shares locked at launch. The junior seed is the vault's own
    /// xBASKET balance.
    pub fn locked_seed_shares(env: Env) -> i128 {
        storage::locked_senior_shares(&env)
    }

    /// Nominal sUSD value of `shares`, rounded down.
    pub fn assets_from_shares(env: Env, shares: i128) -> Result<i128, Error> {
        require_non_negative(shares)?;
        Pool::load(&env)?.senior_value(&env, shares)
    }

    /// Shares worth at most `amount` of nominal sUSD, rounded down.
    pub fn shares_from_assets(env: Env, amount: i128) -> Result<i128, Error> {
        require_non_negative(amount)?;
        let pool = Pool::load(&env)?;
        let senior_nav = pool.positive_senior_nav()?;
        math::mul_div_floor(&env, amount, pool.senior.total_shares, senior_nav)
    }

    // ---- Views ----

    /// 7-decimal USD value of all sUSD, locked seed included.
    pub fn total_supply(env: Env) -> Result<i128, Error> {
        Ok(Pool::load(&env)?.eff_senior_nav())
    }

    pub fn tranche_state(env: Env) -> Result<TrancheState, Error> {
        let pool = Pool::load(&env)?;
        let eusd = EusdClient::new(&env, &pool.config.eusd);
        let underlying_status = eusd.valuation_status();
        let junior_nav_usd = pool.junior_nav();
        let rate = pool.weusd_rate(&env);
        let owed = pool.senior_yield(&env, rate)?;
        let senior_claim = math::add(pool.senior.nav, owed)?;
        // Both operations lower the ratio, so sitting exactly at 115% leaves no room.
        let has_room = underlying_status == ValuationStatus::Live
            && math::compare_bps(&env, pool.total_nav, senior_claim, MIN_CR_BPS)?.is_gt();
        Ok(TrancheState {
            weusd_balance: pool.weusd_balance,
            total_nav_usd: pool.total_nav,
            senior_nav_usd: pool.senior.nav,
            eff_senior_nav_usd: pool.eff_senior_nav(),
            junior_nav_usd,
            total_senior_shares: pool.senior.total_shares,
            total_junior_shares: pool.total_junior_shares(&env),
            cr_bps: math::ratio_bps(&env, pool.total_nav, pool.senior.nav),
            junior_leverage_bps: math::ratio_bps(&env, pool.total_nav, junior_nav_usd),
            hwm_rate: pool.senior.hwm_rate,
            current_weusd_rate: rate,
            last_epoch_ts: pool.senior.last_epoch_ts,
            underlying_status,
            underlying_min_obs_ts: eusd.snapshot_min_obs_ts(),
            mint_senior_allowed: has_room && pool.senior.nav > 0,
            redeem_junior_allowed: has_room,
        })
    }

    pub fn admin(env: Env) -> Address {
        storage::config(&env).admin
    }

    pub fn weusd(env: Env) -> Address {
        storage::config(&env).weusd
    }

    pub fn eusd(env: Env) -> Address {
        storage::config(&env).eusd
    }

    pub fn xbasket(env: Env) -> Address {
        storage::config(&env).xbasket
    }
}

/// SEP-41 over the senior share ledger. Amounts are nominal sUSD.
#[contractimpl]
impl TokenInterface for TrancheVault {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        OzAllowance::allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        OzAllowance::set_allowance(&env, &from, &spender, amount, live_until_ledger);
        storage::extend_instance(&env);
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
        SUSD_DECIMALS
    }

    fn name(env: Env) -> String {
        storage::token_name(&env)
    }

    fn symbol(env: Env) -> String {
        storage::token_symbol(&env)
    }
}

/// Both tranches at eUSD's last accepted valuation, read once per call.
struct Pool {
    config: Config,
    senior: Senior,
    weusd_balance: i128,
    /// USD value of `weusd_balance`.
    total_nav: i128,
}

/// A pool with every payable gain paid to sUSD, in memory only until recorded.
struct Settled {
    pool: Pool,
    rebase: Option<events::SeniorRebase>,
}

impl Settled {
    fn record(self, env: &Env) -> Pool {
        if let Some(rebase) = self.rebase {
            storage::set_senior(env, &self.pool.senior);
            rebase.publish(env);
        }
        self.pool
    }
}

/// The USD leg of a trade and what the user gets for it: shares, xBASKET or weUSD.
struct Quote {
    usd: i128,
    output: i128,
}

impl Pool {
    fn load(env: &Env) -> Result<Self, Error> {
        let config = storage::config(env);
        let senior = storage::senior(env)?;
        let vault = env.current_contract_address();
        let weusd_balance = TokenClient::new(env, &config.weusd).balance(&vault);
        let total_nav = WeusdClient::new(env, &config.weusd).convert_to_assets(&weusd_balance);
        Ok(Self {
            config,
            senior,
            weusd_balance,
            total_nav,
        })
    }

    fn load_live(env: &Env) -> Result<Self, Error> {
        let pool = Self::load(env)?;
        require_live(env, &pool.config)?;
        Ok(pool)
    }

    /// Where every trade starts, except sUSD redemptions. `weusd_in` is a deposit
    /// about to be made that raises the collateral ratio.
    fn settled(env: &Env, weusd_in: i128) -> Result<Settled, Error> {
        Self::load_live(env)?.settle(env, weusd_in)
    }

    /// Where sUSD redemptions start. They go ahead whatever eUSD's status is, but
    /// like epochs, rebases wait for `Live`.
    fn settled_if_live(env: &Env) -> Result<Settled, Error> {
        let pool = Self::load(env)?;
        match require_live(env, &pool.config) {
            Ok(()) => pool.settle(env, 0),
            Err(_) => Ok(Settled { pool, rebase: None }),
        }
    }

    /// Pays sUSD whatever `sync_epoch` would.
    fn settle(mut self, env: &Env, weusd_in: i128) -> Result<Settled, Error> {
        let usd_in = match weusd_in {
            1.. => self.usd_value(env, weusd_in),
            _ => 0,
        };
        let backing = math::add(self.total_nav, usd_in)?;
        let (paid, hwm_rate) = self.payable_senior_yield(env, self.weusd_rate(env), backing)?;
        if paid == 0 {
            return Ok(Settled {
                pool: self,
                rebase: None,
            });
        }
        let old_senior_nav_usd = self.senior.nav;
        self.senior.nav = math::add(old_senior_nav_usd, paid)?;
        self.senior.hwm_rate = hwm_rate;
        self.senior.last_epoch_ts = env.ledger().timestamp();
        let rebase = events::SeniorRebase {
            old_senior_nav_usd,
            new_senior_nav_usd: self.senior.nav,
            total_senior_shares: self.senior.total_shares,
            hwm_rate,
        };
        Ok(Settled {
            pool: self,
            rebase: Some(rebase),
        })
    }

    // ---- Valuation ----

    /// What sUSD is worth. Capping at the collateral means early redeemers cannot
    /// exit at par and leave the shortfall to everyone else.
    fn eff_senior_nav(&self) -> i128 {
        self.senior.nav.min(self.total_nav)
    }

    fn positive_senior_nav(&self) -> Result<i128, Error> {
        match self.eff_senior_nav() {
            0 => Err(Error::ZeroNav),
            nav => Ok(nav),
        }
    }

    /// Whatever sUSD is not owed, down to zero.
    fn junior_nav(&self) -> i128 {
        (self.total_nav - self.senior.nav).max(0)
    }

    fn positive_junior_nav(&self) -> Result<i128, Error> {
        match self.junior_nav() {
            0 => Err(Error::JuniorInsolvent),
            nav => Ok(nav),
        }
    }

    fn total_junior_shares(&self, env: &Env) -> i128 {
        XBasketClient::new(env, &self.config.xbasket).total_supply()
    }

    fn usd_value(&self, env: &Env, weusd: i128) -> i128 {
        WeusdClient::new(env, &self.config.weusd).convert_to_assets(&weusd)
    }

    /// USD value of one whole weUSD.
    fn weusd_rate(&self, env: &Env) -> i128 {
        self.usd_value(env, WEUSD_UNIT)
    }

    /// Nominal sUSD value of `shares`, rounded down.
    fn senior_value(&self, env: &Env, shares: i128) -> Result<i128, Error> {
        math::mul_div_floor(env, shares, self.eff_senior_nav(), self.senior.total_shares)
    }

    /// weUSD that settles `usd`, rounded down. `usd` never exceeds `total_nav`,
    /// so this never exceeds the vault's balance.
    fn weusd_for(&self, env: &Env, usd: i128) -> Result<i128, Error> {
        math::mul_div_floor(env, self.weusd_balance, usd, self.total_nav)
    }

    /// Shares to take from `owner` for a nominal `amount`: all of them when
    /// `amount` is the full displayed balance, otherwise rounded up against the
    /// owner.
    fn shares_to_debit(&self, env: &Env, owner: &Address, amount: i128) -> Result<i128, Error> {
        require_positive(amount)?;
        let senior_nav = self.positive_senior_nav()?;
        let owned = storage::shares(env, owner);
        let displayed = self.senior_value(env, owned)?;
        if amount > displayed {
            Err(Error::InsufficientBalance)
        } else if amount == displayed {
            Ok(owned)
        } else {
            math::mul_div_ceil(env, amount, self.senior.total_shares, senior_nav)
        }
    }

    // ---- Quotes ----

    fn quote_mint_senior(&self, env: &Env, weusd_in: i128) -> Result<Quote, Error> {
        require_positive(weusd_in)?;
        if self.senior.nav == 0 || self.total_nav < self.senior.nav {
            return Err(Error::SeniorInsolvent);
        }
        let usd = require_output(self.usd_value(env, weusd_in))?;
        if self.senior_yield(env, self.weusd_rate(env))? > 0 {
            return Err(Error::SeniorYieldOwed);
        }
        require_min_cr(
            env,
            math::add(self.total_nav, usd)?,
            math::add(self.senior.nav, usd)?,
        )?;
        let shares = math::mul_div_floor(env, usd, self.senior.total_shares, self.senior.nav)?;
        Ok(Quote {
            usd,
            output: require_output(shares)?,
        })
    }

    fn quote_redeem_senior(&self, env: &Env, shares_in: i128) -> Result<Quote, Error> {
        require_positive(shares_in)?;
        if shares_in > self.senior.total_shares {
            return Err(Error::InsufficientShares);
        }
        self.positive_senior_nav()?;
        let usd = self.senior_value(env, shares_in)?;
        Ok(Quote {
            usd,
            output: require_output(self.weusd_for(env, usd)?)?,
        })
    }

    fn quote_mint_junior(&self, env: &Env, weusd_in: i128) -> Result<Quote, Error> {
        require_positive(weusd_in)?;
        let junior_nav = self.positive_junior_nav()?;
        let usd = require_output(self.usd_value(env, weusd_in))?;
        let xbasket = math::mul_div_floor(env, usd, self.total_junior_shares(env), junior_nav)?;
        Ok(Quote {
            usd,
            output: require_output(xbasket)?,
        })
    }

    /// Prices xBASKET net of any yield sUSD is still owed, so whoever leaves first
    /// does not leave their part of it to the others.
    fn quote_redeem_junior(&self, env: &Env, xbasket_in: i128) -> Result<Quote, Error> {
        require_positive(xbasket_in)?;
        let owed = self.senior_yield(env, self.weusd_rate(env))?;
        let senior_claim = math::add(self.senior.nav, owed)?;
        let junior_nav = match math::sub(self.total_nav, senior_claim)? {
            1.. => self.total_nav - senior_claim,
            _ => return Err(Error::JuniorInsolvent),
        };
        let total_junior_shares = self.total_junior_shares(env);
        if xbasket_in > total_junior_shares {
            return Err(Error::InsufficientShares);
        }
        let usd = math::mul_div_floor(env, junior_nav, xbasket_in, total_junior_shares)?;
        let weusd_out = require_output(self.weusd_for(env, usd)?)?;
        let remaining = math::sub(self.weusd_balance, weusd_out)?;
        require_min_cr(env, self.usd_value(env, remaining), senior_claim)?;
        Ok(Quote {
            usd,
            output: weusd_out,
        })
    }

    // ---- Epochs ----

    /// The next epoch's outcome when one weUSD is worth `rate`.
    fn next_epoch(&self, env: &Env, rate: i128) -> Result<EpochPreview, Error> {
        let Senior { nav, hwm_rate, .. } = self.senior;
        if self.total_nav < nav {
            return Ok(EpochPreview {
                outcome: EpochOutcome::Shortfall,
                senior_nav_usd: nav,
                hwm_rate,
            });
        }
        let (paid, hwm_rate) = self.payable_senior_yield(env, rate, self.total_nav)?;
        Ok(EpochPreview {
            outcome: match paid {
                0 => EpochOutcome::Buffered,
                _ => EpochOutcome::PositiveRebase,
            },
            senior_nav_usd: math::add(nav, paid)?,
            hwm_rate,
        })
    }

    /// sUSD's part of a rise from the high-water mark to `rate`.
    fn senior_yield(&self, env: &Env, rate: i128) -> Result<i128, Error> {
        let Senior { nav, hwm_rate, .. } = self.senior;
        if rate <= hwm_rate {
            return Ok(0);
        }
        math::mul_bps_div_floor(
            env,
            nav,
            rate - hwm_rate,
            storage::senior_yield_share_bps(env),
            hwm_rate,
        )
    }

    /// How much of that yield leaves sUSD 115% covered by `backing`, and the mark
    /// once it is paid.
    ///
    /// The mark is the rate up to which sUSD has been paid. It only passes the
    /// part of a rise that is paid for, so the rest stays owed. At ordinary prices
    /// that is at most the last step of the rate, held back by rounding: trades
    /// leave sUSD as well covered as a rebase must, and a rise brings more new
    /// collateral than sUSD is owed for it.
    fn payable_senior_yield(
        &self,
        env: &Env,
        rate: i128,
        backing: i128,
    ) -> Result<(i128, i128), Error> {
        let Senior { nav, hwm_rate, .. } = self.senior;
        let owed = self.senior_yield(env, rate)?;
        let ceiling = math::mul_div_floor(env, backing, math::BPS_DENOMINATOR, MIN_CR_BPS.into())?;
        let room = math::sub(ceiling, nav)?;
        if owed == 0 || room <= 0 {
            return Ok((0, hwm_rate));
        }
        if owed <= room {
            return Ok((owed, rate));
        }
        let paid_up_to = hwm_rate + math::mul_div_floor(env, rate - hwm_rate, room, owed)?;
        Ok(match self.senior_yield(env, paid_up_to)? {
            0 => (0, hwm_rate),
            paid => (paid, paid_up_to),
        })
    }

    // ---- Collateral ----

    fn pull_weusd(&self, env: &Env, from: &Address, amount: i128) -> Result<(), Error> {
        pull_exact(env, &self.config.weusd, from, amount, self.weusd_balance)
    }

    fn pay_weusd(&self, env: &Env, to: &Address, amount: i128) {
        TokenClient::new(env, &self.config.weusd).transfer(
            &env.current_contract_address(),
            to,
            &amount,
        );
    }
}

/// The caller must already have authorized `user`.
fn redeem_senior(
    env: &Env,
    mut pool: Pool,
    user: Address,
    shares: i128,
    to: Address,
    min_weusd_out: i128,
) -> Result<i128, Error> {
    require_positive(shares)?;
    require_not_vault(env, &to)?;
    let owned = storage::shares(env, &user);
    if shares > owned {
        return Err(Error::InsufficientShares);
    }
    let quote = pool.quote_redeem_senior(env, shares)?;
    let weusd_out = quote.output;
    require_min_out(weusd_out, min_weusd_out)?;

    // Rounded up, so sUSD is never owed more than its remaining shares account for.
    // At most all of `nav`, because `shares <= total_shares`.
    let nav_reduction = math::mul_div_ceil(env, pool.senior.nav, shares, pool.senior.total_shares)?;
    pool.senior.nav = math::sub(pool.senior.nav, nav_reduction)?;
    pool.senior.total_shares = math::sub(pool.senior.total_shares, shares)?;
    storage::set_senior(env, &pool.senior);
    storage::set_shares(env, &user, math::sub(owned, shares)?);
    storage::extend_instance(env);
    pool.pay_weusd(env, &to, weusd_out);

    events::Burn {
        from: user.clone(),
        amount: quote.usd,
    }
    .publish(env);
    events::RedeemSenior {
        user,
        to,
        shares,
        usd_owed: quote.usd,
        weusd_out,
    }
    .publish(env);
    Ok(weusd_out)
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

fn balance(env: &Env, user: &Address) -> Result<i128, Error> {
    match storage::shares(env, user) {
        0 => Ok(0),
        shares => Pool::load(env)?.senior_value(env, shares),
    }
}

fn transfer_amount(
    env: &Env,
    from: &Address,
    to: &MuxedAddress,
    amount: i128,
) -> Result<(), Error> {
    let shares = Pool::load(env)?.shares_to_debit(env, from, amount)?;
    move_shares(env, from, to, shares, amount)
}

fn move_shares_exact(env: &Env, from: Address, to: Address, shares: i128) -> Result<(), Error> {
    require_positive(shares)?;
    let amount = Pool::load(env)?.senior_value(env, shares)?;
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

fn require_live(env: &Env, config: &Config) -> Result<(), Error> {
    match EusdClient::new(env, &config.eusd).valuation_status() {
        ValuationStatus::Live => Ok(()),
        _ => Err(Error::UnderlyingValuationNotLive),
    }
}

fn require_min_cr(env: &Env, total_nav: i128, senior_nav: i128) -> Result<(), Error> {
    if math::compare_bps(env, total_nav, senior_nav, MIN_CR_BPS)?.is_lt() {
        return Err(Error::CollateralRatioTooLow);
    }
    Ok(())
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

/// Passes `amount` through unless the inputs were too small to produce any.
fn require_output(amount: i128) -> Result<i128, Error> {
    if amount <= 0 {
        return Err(Error::ZeroOutput);
    }
    Ok(amount)
}

fn require_min_out(amount: i128, minimum: i128) -> Result<(), Error> {
    if amount < minimum {
        return Err(Error::MinOutNotMet);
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
