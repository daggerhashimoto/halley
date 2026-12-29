#![no_std]
//! Stateless single-transaction USDC zapper for Velorum V1 (`eUSD`, `weUSD`)
//! and V2 (`sUSD`, `xBASKET`).
//!
//! * **`zap_in`**: pulls at most `max_usdc_in` from `user`, executes direct
//!   `exact_out` swaps on the configured SushiSwap V3 / Aquarius pools to acquire
//!   the exact stroops required by `ElasticVault::mint_shares`, optionally wraps
//!   into `weUSD` and mints `sUSD` or `xBASKET`, forwards the exact shares/tokens
//!   to `user`, and refunds any unspent `USDC`. Leaves zero reserve-token dust,
//!   so `user` never needs Classic trustlines for SAC basket assets (e.g. `CETES`).
//! * **`zap_out`**: pulls `user`'s `eUSD` shares, `weUSD`, `sUSD` shares, or
//!   `xBASKET`, unwinds to the reserve basket via `ElasticVault::redeem_shares`
//!   (reverting if any leg would create a stranded `Claim`), swaps every leg
//!   `exact_in` back to `USDC`, and pays `user`.

mod dex;
mod errors;
mod events;
pub mod interfaces;
mod storage;

#[cfg(test)]
#[macro_use]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, contracttype, token::TokenClient, Address, Env, Vec};

pub use errors::Error;
pub use storage::{AquariusRoute, Config, PoolRoute, SushiV3Route};

use interfaces::{ElasticVaultClient, TrancheVaultClient, WeUsdClient};

/// Which Velorum position `zap_in` mints or `zap_out` unwinds.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Target {
    /// Raw `eUSD` shares (13 decimals).
    Eusd = 0,
    /// Wrapped `weUSD` tokens (13 decimals, 1:1 with `eUSD` shares).
    WeUsd = 1,
    /// Senior `sUSD` shares (13 decimals).
    SUsd = 2,
    /// Junior `xBASKET` tokens (13 decimals).
    XBasket = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ZapInResult {
    pub usdc_spent: i128,
    pub usdc_refunded: i128,
    pub eusd_shares: i128,
    pub target_out: i128,
    pub usdc_per_leg: Vec<i128>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ZapOutResult {
    pub eusd_shares: i128,
    pub usdc_out: i128,
    pub usdc_per_leg: Vec<i128>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ZapInQuote {
    pub total_usdc_in: i128,
    pub usdc_per_leg: Vec<i128>,
    pub assets_in: Vec<i128>,
    pub target_out: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ZapOutQuote {
    pub eusd_shares: i128,
    pub assets_out: Vec<i128>,
    pub usdc_per_leg: Vec<i128>,
    pub total_usdc_out: i128,
}

#[contract]
pub struct BasketZapper;

#[contractimpl]
impl BasketZapper {
    /// Pins core protocol addresses and validates every direct pool route
    /// against `eusd.asset_configs()` at deployment.
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        eusd: Address,
        weusd: Address,
        tranche_vault: Option<Address>,
        routes: Vec<PoolRoute>,
    ) -> Result<(), Error> {
        if WeUsdClient::new(&env, &weusd).asset() != eusd {
            return Err(Error::InvalidVaultConfig);
        }
        let xbasket = match &tranche_vault {
            Some(tv) => {
                let tv_client = TrancheVaultClient::new(&env, tv);
                if tv_client.eusd() != eusd || tv_client.weusd() != weusd {
                    return Err(Error::InvalidVaultConfig);
                }
                Some(tv_client.xbasket())
            }
            None => None,
        };

        let asset_configs = ElasticVaultClient::new(&env, &eusd).asset_configs();
        if asset_configs.is_empty() || routes.len() != asset_configs.len() {
            return Err(Error::InvalidRouteLength);
        }
        let mut assets = Vec::new(&env);
        for (cfg, route) in asset_configs.iter().zip(routes.iter()) {
            dex::validate_route(&env, &usdc, &cfg.token, &route)?;
            assets.push_back(cfg.token);
        }

        storage::set_config(
            &env,
            &Config {
                admin,
                usdc,
                eusd,
                weusd,
                tranche_vault,
                xbasket,
                assets,
            },
        );
        storage::set_routes(&env, &routes);
        storage::set_paused(&env, false);
        storage::extend_instance(&env);
        Ok(())
    }

    // ---- Zap In ----

    /// Spends up to `max_usdc_in` of `USDC` to mint exact `shares_out` of `eUSD`
    /// and deliver `target` (`Eusd`, `WeUsd`, `SUsd`, or `XBasket`) to `user` in
    /// one atomic transaction. Unused `USDC` is refunded to `user`.
    #[allow(clippy::too_many_arguments)]
    pub fn zap_in(
        env: Env,
        user: Address,
        target: Target,
        shares_out: i128,
        max_usdc_in: i128,
        max_usdc_per_leg: Vec<i128>,
        min_target_out: i128,
        deadline: u64,
    ) -> Result<ZapInResult, Error> {
        user.require_auth();
        if storage::paused(&env) {
            return Err(Error::Paused);
        }
        if env.ledger().timestamp() > deadline {
            return Err(Error::DeadlineExpired);
        }
        if shares_out <= 0 || max_usdc_in <= 0 || min_target_out < 0 {
            return Err(Error::InvalidAmount);
        }

        let cfg = storage::config(&env);
        require_valid_user(&env, &user, &cfg)?;
        let routes = storage::routes(&env);
        if max_usdc_per_leg.len() != cfg.assets.len() {
            return Err(Error::InvalidParamLength);
        }

        let zapper = env.current_contract_address();
        let eusd = ElasticVaultClient::new(&env, &cfg.eusd);
        let needed = eusd.preview_mint_shares(&shares_out);
        if needed.len() != cfg.assets.len() {
            return Err(Error::InvalidRouteLength);
        }

        // Pull max USDC budget from user (single nested auth; no allowance).
        let usdc = TokenClient::new(&env, &cfg.usdc);
        let usdc_before_pull = usdc.balance(&zapper);
        usdc.transfer(&user, &zapper, &max_usdc_in);
        let usdc_pulled = usdc
            .balance(&zapper)
            .checked_sub(usdc_before_pull)
            .ok_or(Error::MathOverflow)?;
        if usdc_pulled != max_usdc_in {
            return Err(Error::InvalidAmount);
        }

        // Buy the exact stroops required for every leg (zero reserve dust).
        let mut usdc_per_leg = Vec::new(&env);
        let mut total_usdc_spent: i128 = 0;
        for i in 0..cfg.assets.len() {
            let asset = cfg.assets.get_unchecked(i);
            let route = routes.get_unchecked(i);
            let need_i = needed.get_unchecked(i);
            let max_i = max_usdc_per_leg.get_unchecked(i);
            if max_i <= 0 {
                return Err(Error::InvalidAmount);
            }
            let remaining = max_usdc_in
                .checked_sub(total_usdc_spent)
                .ok_or(Error::MathOverflow)?;
            if remaining <= 0 {
                return Err(Error::MaxUsdcExceeded);
            }
            // Quote exact USDC needed before swapping so per-leg vs global caps
            // always surface typed errors cleanly (never an opaque pool trap)
            // and Aquarius's upfront `in_max` pull stays within `remaining`.
            let quoted_i = dex::quote_exact_out(&env, &route, need_i)?;
            if quoted_i > max_i {
                return Err(Error::LegMaxUsdcExceeded);
            }
            if quoted_i > remaining {
                return Err(Error::MaxUsdcExceeded);
            }
            let eff_max_i = if max_i < remaining { max_i } else { remaining };

            let spent_i = dex::swap_usdc_for_exact_asset(
                &env, &cfg.usdc, &asset, &route, need_i, quoted_i, eff_max_i,
            )?;
            total_usdc_spent = total_usdc_spent
                .checked_add(spent_i)
                .ok_or(Error::MathOverflow)?;
            if total_usdc_spent > max_usdc_in {
                return Err(Error::MaxUsdcExceeded);
            }
            usdc_per_leg.push_back(spent_i);
        }

        // Mint exact `shares_out` into `zapper`, consuming 100% of every leg.
        dex::auth_contract_transfers(&env, &cfg.assets, &cfg.eusd, &needed);
        eusd.mint_shares(&zapper, &shares_out, &needed);

        // Deliver target position to `user`.
        let target_out = match target {
            Target::Eusd => {
                if shares_out < min_target_out {
                    return Err(Error::MinTargetOutNotMet);
                }
                eusd.transfer_shares(&zapper, &user, &shares_out);
                shares_out
            }
            Target::WeUsd => {
                if shares_out < min_target_out {
                    return Err(Error::MinTargetOutNotMet);
                }
                dex::auth_contract_transfer_shares(&env, &cfg.eusd, &cfg.weusd, shares_out);
                let weusd_out =
                    WeUsdClient::new(&env, &cfg.weusd).wrap_shares(&zapper, &shares_out);
                if weusd_out < min_target_out {
                    return Err(Error::MinTargetOutNotMet);
                }
                TokenClient::new(&env, &cfg.weusd).transfer(&zapper, &user, &weusd_out);
                weusd_out
            }
            Target::SUsd => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                dex::auth_contract_transfer_shares(&env, &cfg.eusd, &cfg.weusd, shares_out);
                let weusd_out =
                    WeUsdClient::new(&env, &cfg.weusd).wrap_shares(&zapper, &shares_out);

                dex::auth_contract_transfer(&env, &cfg.weusd, &tv_addr, weusd_out);
                let tv = TrancheVaultClient::new(&env, &tv_addr);
                let senior_shares = tv.mint_senior(&zapper, &weusd_out, &min_target_out);
                if senior_shares < min_target_out {
                    return Err(Error::MinTargetOutNotMet);
                }
                tv.transfer_shares(&zapper, &user, &senior_shares);
                senior_shares
            }
            Target::XBasket => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                let xb_addr = cfg.xbasket.ok_or(Error::TrancheNotConfigured)?;
                dex::auth_contract_transfer_shares(&env, &cfg.eusd, &cfg.weusd, shares_out);
                let weusd_out =
                    WeUsdClient::new(&env, &cfg.weusd).wrap_shares(&zapper, &shares_out);

                dex::auth_contract_transfer(&env, &cfg.weusd, &tv_addr, weusd_out);
                let xb_out = TrancheVaultClient::new(&env, &tv_addr).mint_junior(
                    &zapper,
                    &weusd_out,
                    &min_target_out,
                );
                if xb_out < min_target_out {
                    return Err(Error::MinTargetOutNotMet);
                }
                TokenClient::new(&env, &xb_addr).transfer(&zapper, &user, &xb_out);
                xb_out
            }
        };

        // Refund unused USDC budget back to `user`.
        let usdc_refunded = max_usdc_in
            .checked_sub(total_usdc_spent)
            .ok_or(Error::MathOverflow)?;
        if usdc_refunded > 0 {
            usdc.transfer(&zapper, &user, &usdc_refunded);
        }

        storage::extend_instance(&env);
        events::ZapIn {
            user,
            target,
            usdc_spent: total_usdc_spent,
            eusd_shares: shares_out,
            target_out,
            usdc_per_leg: usdc_per_leg.clone(),
        }
        .publish(&env);

        Ok(ZapInResult {
            usdc_spent: total_usdc_spent,
            usdc_refunded,
            eusd_shares: shares_out,
            target_out,
            usdc_per_leg,
        })
    }

    // ---- Zap Out ----

    /// Unwinds `amount_in` of `source` (`eUSD` shares, `weUSD`, `sUSD` shares,
    /// or `xBASKET`), redeems the proportional basket, swaps every leg back to
    /// `USDC`, and pays `user` in one atomic transaction.
    ///
    /// Reverts with [`Error::PartialRedemption`] if any reserve transfer fails
    /// and becomes an unpaid `ElasticVault` claim, so claims are never stranded
    /// under the zapper address.
    pub fn zap_out(
        env: Env,
        user: Address,
        source: Target,
        amount_in: i128,
        min_usdc_out: i128,
        min_usdc_per_leg: Vec<i128>,
        deadline: u64,
    ) -> Result<ZapOutResult, Error> {
        user.require_auth();
        if storage::paused(&env) {
            return Err(Error::Paused);
        }
        if env.ledger().timestamp() > deadline {
            return Err(Error::DeadlineExpired);
        }
        if amount_in <= 0 || min_usdc_out < 0 {
            return Err(Error::InvalidAmount);
        }

        let cfg = storage::config(&env);
        require_valid_user(&env, &user, &cfg)?;
        let routes = storage::routes(&env);
        if min_usdc_per_leg.len() != cfg.assets.len() {
            return Err(Error::InvalidParamLength);
        }

        let zapper = env.current_contract_address();
        let eusd = ElasticVaultClient::new(&env, &cfg.eusd);

        // Pull `source` from `user` and unwind down to raw `eUSD` shares in `zapper`.
        let eusd_shares = match source {
            Target::Eusd => {
                eusd.transfer_shares(&user, &zapper, &amount_in);
                amount_in
            }
            Target::WeUsd => {
                TokenClient::new(&env, &cfg.weusd).transfer(&user, &zapper, &amount_in);
                WeUsdClient::new(&env, &cfg.weusd).unwrap(&zapper, &amount_in)
            }
            Target::SUsd => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                let tv = TrancheVaultClient::new(&env, &tv_addr);
                tv.transfer_shares(&user, &zapper, &amount_in);
                let weusd_out = tv.redeem_senior(&zapper, &amount_in, &zapper, &1);
                WeUsdClient::new(&env, &cfg.weusd).unwrap(&zapper, &weusd_out)
            }
            Target::XBasket => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                let xb_addr = cfg.xbasket.ok_or(Error::TrancheNotConfigured)?;
                TokenClient::new(&env, &xb_addr).transfer(&user, &zapper, &amount_in);
                let weusd_out = TrancheVaultClient::new(&env, &tv_addr)
                    .redeem_junior(&zapper, &amount_in, &zapper, &1);
                WeUsdClient::new(&env, &cfg.weusd).unwrap(&zapper, &weusd_out)
            }
        };

        // Snapshot reserve balances & existing claims before redeeming.
        let mut bals_before = Vec::new(&env);
        let mut claims_before = Vec::new(&env);
        let mut min_zeros = Vec::new(&env);
        for asset in cfg.assets.iter() {
            bals_before.push_back(TokenClient::new(&env, &asset).balance(&zapper));
            claims_before.push_back(eusd.claim_of(&zapper, &asset));
            min_zeros.push_back(0i128);
        }

        let owed = eusd.redeem_shares(&zapper, &eusd_shares, &zapper, &min_zeros);
        if owed.len() != cfg.assets.len() {
            return Err(Error::InvalidRouteLength);
        }

        // Verify full delivery (zero stranded claims) and swap every leg into USDC.
        let mut usdc_per_leg = Vec::new(&env);
        let mut total_usdc_out: i128 = 0;
        for i in 0..cfg.assets.len() {
            let asset = cfg.assets.get_unchecked(i);
            let route = routes.get_unchecked(i);
            let owed_i = owed.get_unchecked(i);
            let min_i = min_usdc_per_leg.get_unchecked(i);

            let claim_after = eusd.claim_of(&zapper, &asset);
            if claim_after != claims_before.get_unchecked(i) {
                return Err(Error::PartialRedemption);
            }
            let got_i = TokenClient::new(&env, &asset)
                .balance(&zapper)
                .checked_sub(bals_before.get_unchecked(i))
                .ok_or(Error::MathOverflow)?;
            if got_i != owed_i {
                return Err(Error::PartialRedemption);
            }

            let usdc_i = if got_i == 0 {
                if min_i > 0 {
                    return Err(Error::LegMinUsdcNotMet);
                }
                0
            } else {
                dex::swap_exact_asset_for_usdc(&env, &cfg.usdc, &asset, &route, got_i, min_i)?
            };

            total_usdc_out = total_usdc_out
                .checked_add(usdc_i)
                .ok_or(Error::MathOverflow)?;
            usdc_per_leg.push_back(usdc_i);
        }

        if total_usdc_out < min_usdc_out {
            return Err(Error::MinUsdcNotMet);
        }
        if total_usdc_out > 0 {
            TokenClient::new(&env, &cfg.usdc).transfer(&zapper, &user, &total_usdc_out);
        }

        storage::extend_instance(&env);
        events::ZapOut {
            user,
            source,
            source_in: amount_in,
            eusd_shares,
            usdc_out: total_usdc_out,
            usdc_per_leg: usdc_per_leg.clone(),
        }
        .publish(&env);

        Ok(ZapOutResult {
            eusd_shares,
            usdc_out: total_usdc_out,
            usdc_per_leg,
        })
    }

    // ---- On-Chain Quotes / Views ----

    /// Simulates the exact USDC required per leg and target output for `shares_out`.
    pub fn preview_zap_in(env: Env, target: Target, shares_out: i128) -> Result<ZapInQuote, Error> {
        if shares_out <= 0 {
            return Err(Error::InvalidAmount);
        }
        let cfg = storage::config(&env);
        let routes = storage::routes(&env);
        let needed = ElasticVaultClient::new(&env, &cfg.eusd).preview_mint_shares(&shares_out);

        let mut usdc_per_leg = Vec::new(&env);
        let mut total_usdc_in: i128 = 0;
        for (route, need_i) in routes.iter().zip(needed.iter()) {
            let usdc_i = dex::quote_exact_out(&env, &route, need_i)?;
            total_usdc_in = total_usdc_in
                .checked_add(usdc_i)
                .ok_or(Error::MathOverflow)?;
            usdc_per_leg.push_back(usdc_i);
        }

        let target_out = match target {
            Target::Eusd | Target::WeUsd => shares_out,
            Target::SUsd => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                TrancheVaultClient::new(&env, &tv_addr).preview_mint_senior(&shares_out)
            }
            Target::XBasket => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                TrancheVaultClient::new(&env, &tv_addr).preview_mint_junior(&shares_out)
            }
        };

        Ok(ZapInQuote {
            total_usdc_in,
            usdc_per_leg,
            assets_in: needed,
            target_out,
        })
    }

    /// Simulates the exact USDC output per leg for unwinding `amount_in` of `source`.
    pub fn preview_zap_out(
        env: Env,
        source: Target,
        amount_in: i128,
    ) -> Result<ZapOutQuote, Error> {
        if amount_in <= 0 {
            return Err(Error::InvalidAmount);
        }
        let cfg = storage::config(&env);
        let routes = storage::routes(&env);

        let eusd_shares = match source {
            Target::Eusd | Target::WeUsd => amount_in,
            Target::SUsd => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                TrancheVaultClient::new(&env, &tv_addr).preview_redeem_senior(&amount_in)
            }
            Target::XBasket => {
                let tv_addr = cfg.tranche_vault.ok_or(Error::TrancheNotConfigured)?;
                TrancheVaultClient::new(&env, &tv_addr).preview_redeem_junior(&amount_in)
            }
        };

        let assets_out =
            ElasticVaultClient::new(&env, &cfg.eusd).preview_redeem_shares(&eusd_shares);
        let mut usdc_per_leg = Vec::new(&env);
        let mut total_usdc_out: i128 = 0;
        for (route, out_i) in routes.iter().zip(assets_out.iter()) {
            let usdc_i = if out_i == 0 {
                0
            } else {
                dex::quote_exact_in(&env, &route, out_i)?
            };
            total_usdc_out = total_usdc_out
                .checked_add(usdc_i)
                .ok_or(Error::MathOverflow)?;
            usdc_per_leg.push_back(usdc_i);
        }

        Ok(ZapOutQuote {
            eusd_shares,
            assets_out,
            usdc_per_leg,
            total_usdc_out,
        })
    }

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn routes(env: Env) -> Vec<PoolRoute> {
        storage::routes(&env)
    }

    pub fn paused(env: Env) -> bool {
        storage::paused(&env)
    }

    // ---- Admin ----

    /// Updates direct liquidity pool routes (e.g. if a leg migrates to a new pool).
    pub fn set_routes(env: Env, routes: Vec<PoolRoute>) -> Result<(), Error> {
        let cfg = storage::config(&env);
        cfg.admin.require_auth();
        if routes.len() != cfg.assets.len() {
            return Err(Error::InvalidRouteLength);
        }
        for (asset, route) in cfg.assets.iter().zip(routes.iter()) {
            dex::validate_route(&env, &cfg.usdc, &asset, &route)?;
        }
        let count = routes.len();
        storage::set_routes(&env, &routes);
        storage::extend_instance(&env);
        events::RoutesUpdated {
            admin: cfg.admin,
            count,
        }
        .publish(&env);
        Ok(())
    }

    /// Attaches a `TrancheVault` if the zapper was initially deployed V1-only.
    pub fn set_tranche_vault(env: Env, tranche_vault: Address) -> Result<(), Error> {
        let mut cfg = storage::config(&env);
        cfg.admin.require_auth();
        if cfg.tranche_vault.is_some() {
            return Err(Error::InvalidVaultConfig);
        }
        let tv = TrancheVaultClient::new(&env, &tranche_vault);
        if tv.eusd() != cfg.eusd || tv.weusd() != cfg.weusd {
            return Err(Error::InvalidVaultConfig);
        }
        let xbasket = tv.xbasket();
        cfg.tranche_vault = Some(tranche_vault.clone());
        cfg.xbasket = Some(xbasket.clone());
        storage::set_config(&env, &cfg);
        storage::extend_instance(&env);
        events::TrancheVaultSet {
            admin: cfg.admin,
            tranche_vault,
            xbasket,
        }
        .publish(&env);
        Ok(())
    }

    /// Emergency pause for new zaps (does not affect direct vault redemptions).
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        let cfg = storage::config(&env);
        cfg.admin.require_auth();
        storage::set_paused(&env, paused);
        storage::extend_instance(&env);
        events::PausedChanged {
            admin: cfg.admin,
            paused,
        }
        .publish(&env);
        Ok(())
    }
}

fn require_valid_user(env: &Env, user: &Address, cfg: &Config) -> Result<(), Error> {
    if user == &env.current_contract_address()
        || user == &cfg.eusd
        || user == &cfg.weusd
        || cfg.tranche_vault.as_ref() == Some(user)
    {
        return Err(Error::InvalidUser);
    }
    Ok(())
}
