//! Direct pool swap & quote adapters for SushiSwap V3 and Aquarius on Soroban.
//!
//! Each swap authorizes the exact sub-invocation `token.transfer(zapper, pool, amount)`
//! using `env.authorize_as_current_contract`, matching the live Mainnet auth trees:
//!
//! * **SushiSwap V3 (`exact_out`)**: calls `quote_exact_output` on-chain right before
//!   `swap` so the authorized `USDC.transfer` amount matches the pool's exact pull
//!   even if another trade moved the tick in the same ledger.
//! * **Aquarius (`swap_strict_receive`)**: pulls `in_max` up front and refunds change,
//!   so authorizing `in_max` always matches without an extra quote call.
//! * **Exact-in (`zap_out`)**: the input token quantity is already known exactly for
//!   both Sushi V3 and Aquarius.

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    symbol_short,
    token::TokenClient,
    vec, Address, Env, IntoVal, Vec, U256,
};

use crate::{
    errors::Error,
    interfaces::{AquariusPoolClient, SushiV3PoolClient},
    storage::{AquariusRoute, PoolRoute, SushiV3Route},
};

/// Uniswap V3 `MIN_SQRT_RATIO + 1` (`4295128740`).
fn min_sqrt_price_limit(env: &Env) -> U256 {
    U256::from_u128(env, 4_295_128_740)
}

/// Uniswap V3 `MAX_SQRT_RATIO - 1` (`1461446703485210103287273052203988822378723970341`).
///
/// Value in hex: `0x00000000_00000000_00000000_fffd8963_efd1fc6a_50648849_5d951d52_63988d25`.
fn max_sqrt_price_limit(env: &Env) -> U256 {
    const BYTES: [u8; 32] = [
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfd, 0x89,
        0x63, 0xef, 0xd1, 0xfc, 0x6a, 0x50, 0x64, 0x88, 0x49, 0x5d, 0x95, 0x1d, 0x52, 0x63, 0x98,
        0x8d, 0x25,
    ];
    U256::from_be_bytes(env, &soroban_sdk::Bytes::from_array(env, &BYTES))
}

fn sqrt_price_limit(env: &Env, zero_for_one: bool) -> U256 {
    if zero_for_one {
        min_sqrt_price_limit(env)
    } else {
        max_sqrt_price_limit(env)
    }
}

/// Authorizes a single `token.transfer(zapper, recipient, amount)` sub-invocation
/// made by the immediately following cross-contract call.
pub fn auth_contract_transfer(env: &Env, token: &Address, recipient: &Address, amount: i128) {
    let zapper = env.current_contract_address();
    let sub = SubContractInvocation {
        context: ContractContext {
            contract: token.clone(),
            fn_name: symbol_short!("transfer"),
            args: (zapper, recipient.clone(), amount).into_val(env),
        },
        sub_invocations: vec![env],
    };
    env.authorize_as_current_contract(vec![env, InvokerContractAuthEntry::Contract(sub)]);
}

/// Authorizes multiple `token_i.transfer(zapper, recipient, amount_i)` calls
/// made by `ElasticVault::mint_shares`.
pub fn auth_contract_transfers(
    env: &Env,
    tokens: &Vec<Address>,
    recipient: &Address,
    amounts: &Vec<i128>,
) {
    let zapper = env.current_contract_address();
    let mut entries = Vec::new(env);
    for (token, amount) in tokens.iter().zip(amounts.iter()) {
        if amount > 0 {
            let sub = SubContractInvocation {
                context: ContractContext {
                    contract: token,
                    fn_name: symbol_short!("transfer"),
                    args: (zapper.clone(), recipient.clone(), amount).into_val(env),
                },
                sub_invocations: vec![env],
            };
            entries.push_back(InvokerContractAuthEntry::Contract(sub));
        }
    }
    env.authorize_as_current_contract(entries);
}

/// Authorizes `eusd.transfer_shares(zapper, weusd, shares)` made by `WeUsd::wrap_shares`.
pub fn auth_contract_transfer_shares(
    env: &Env,
    token: &Address,
    recipient: &Address,
    shares: i128,
) {
    let zapper = env.current_contract_address();
    let sub = SubContractInvocation {
        context: ContractContext {
            contract: token.clone(),
            fn_name: soroban_sdk::Symbol::new(env, "transfer_shares"),
            args: (zapper, recipient.clone(), shares).into_val(env),
        },
        sub_invocations: vec![env],
    };
    env.authorize_as_current_contract(vec![env, InvokerContractAuthEntry::Contract(sub)]);
}

/// Validates that a `PoolRoute` matches `(usdc, asset)` on-chain.
pub fn validate_route(
    env: &Env,
    usdc: &Address,
    asset: &Address,
    route: &PoolRoute,
) -> Result<(), Error> {
    match route {
        PoolRoute::DirectInput => {
            if asset != usdc {
                return Err(Error::InvalidRouteConfig);
            }
            Ok(())
        }
        PoolRoute::SushiV3(SushiV3Route {
            pool,
            usdc_is_token0,
        }) => {
            if asset == usdc {
                return Err(Error::InvalidRouteConfig);
            }
            let client = SushiV3PoolClient::new(env, pool);
            let t0 = client.token0();
            let t1 = client.token1();
            let expected = if *usdc_is_token0 {
                (usdc, asset)
            } else {
                (asset, usdc)
            };
            if &t0 != expected.0 || &t1 != expected.1 {
                return Err(Error::InvalidRouteConfig);
            }
            Ok(())
        }
        PoolRoute::Aquarius(AquariusRoute {
            pool,
            usdc_idx,
            asset_idx,
        }) => {
            if asset == usdc || usdc_idx == asset_idx {
                return Err(Error::InvalidRouteConfig);
            }
            let tokens = AquariusPoolClient::new(env, pool).get_tokens();
            let Some(u_tok) = tokens.get(*usdc_idx) else {
                return Err(Error::InvalidRouteConfig);
            };
            let Some(a_tok) = tokens.get(*asset_idx) else {
                return Err(Error::InvalidRouteConfig);
            };
            if &u_tok != usdc || &a_tok != asset {
                return Err(Error::InvalidRouteConfig);
            }
            Ok(())
        }
    }
}

/// Estimates the exact `USDC` needed to buy `exact_out` of `asset`.
pub fn quote_exact_out(env: &Env, route: &PoolRoute, exact_out: i128) -> Result<i128, Error> {
    if exact_out <= 0 {
        return Err(Error::InvalidAmount);
    }
    match route {
        PoolRoute::DirectInput => Ok(exact_out),
        PoolRoute::SushiV3(SushiV3Route {
            pool,
            usdc_is_token0,
        }) => {
            let zero_for_one = *usdc_is_token0;
            let limit = sqrt_price_limit(env, zero_for_one);
            let res = SushiV3PoolClient::new(env, pool).quote_exact_output(
                &zero_for_one,
                &exact_out,
                &limit,
            );
            let (usdc_in, asset_out_neg) = if *usdc_is_token0 {
                (res.amount0, res.amount1)
            } else {
                (res.amount1, res.amount0)
            };
            let neg_need = exact_out.checked_neg().ok_or(Error::MathOverflow)?;
            if asset_out_neg != neg_need || usdc_in <= 0 {
                return Err(Error::InsufficientSwapOutput);
            }
            Ok(usdc_in)
        }
        PoolRoute::Aquarius(AquariusRoute {
            pool,
            usdc_idx,
            asset_idx,
        }) => {
            let out_u128 = u128::try_from(exact_out).map_err(|_| Error::MathOverflow)?;
            let usdc_u128 = AquariusPoolClient::new(env, pool)
                .estimate_swap_strict_receive(usdc_idx, asset_idx, &out_u128);
            let usdc_in = i128::try_from(usdc_u128).map_err(|_| Error::MathOverflow)?;
            if usdc_in <= 0 {
                return Err(Error::InsufficientSwapOutput);
            }
            Ok(usdc_in)
        }
    }
}

/// Estimates the `USDC` received when selling `exact_in` of `asset`.
pub fn quote_exact_in(env: &Env, route: &PoolRoute, exact_in: i128) -> Result<i128, Error> {
    if exact_in <= 0 {
        return Err(Error::InvalidAmount);
    }
    match route {
        PoolRoute::DirectInput => Ok(exact_in),
        PoolRoute::SushiV3(SushiV3Route {
            pool,
            usdc_is_token0,
        }) => {
            // Selling asset for USDC is the opposite direction of buying asset with USDC.
            let zero_for_one = !*usdc_is_token0;
            let limit = sqrt_price_limit(env, zero_for_one);
            let res = SushiV3PoolClient::new(env, pool).quote_exact_input(
                &zero_for_one,
                &exact_in,
                &limit,
            );
            let usdc_out_neg = if *usdc_is_token0 {
                res.amount0
            } else {
                res.amount1
            };
            let usdc_out = usdc_out_neg.checked_neg().ok_or(Error::MathOverflow)?;
            if usdc_out <= 0 {
                return Err(Error::InsufficientSwapOutput);
            }
            Ok(usdc_out)
        }
        PoolRoute::Aquarius(AquariusRoute {
            pool,
            usdc_idx,
            asset_idx,
        }) => {
            let in_u128 = u128::try_from(exact_in).map_err(|_| Error::MathOverflow)?;
            let usdc_u128 =
                AquariusPoolClient::new(env, pool).estimate_swap(asset_idx, usdc_idx, &in_u128);
            let usdc_out = i128::try_from(usdc_u128).map_err(|_| Error::MathOverflow)?;
            if usdc_out <= 0 {
                return Err(Error::InsufficientSwapOutput);
            }
            Ok(usdc_out)
        }
    }
}

/// Buys **exact** `exact_out` stroops of `asset` from `usdc` held by `zapper`.
///
/// Returns the exact `USDC` spent. Measures token balance deltas so stray
/// donations cannot distort accounting and partial fills always revert.
pub fn swap_usdc_for_exact_asset(
    env: &Env,
    usdc: &Address,
    asset: &Address,
    route: &PoolRoute,
    exact_out: i128,
    quoted_usdc: i128,
    max_usdc: i128,
) -> Result<i128, Error> {
    if exact_out <= 0 || quoted_usdc <= 0 || max_usdc <= 0 {
        return Err(Error::InvalidAmount);
    }
    match route {
        PoolRoute::DirectInput => {
            if exact_out > max_usdc {
                return Err(Error::LegMaxUsdcExceeded);
            }
            Ok(exact_out)
        }
        PoolRoute::SushiV3(SushiV3Route {
            pool,
            usdc_is_token0,
        }) => {
            let zapper = env.current_contract_address();
            let zero_for_one = *usdc_is_token0;
            let limit = sqrt_price_limit(env, zero_for_one);
            let client = SushiV3PoolClient::new(env, pool);

            if quoted_usdc > max_usdc {
                return Err(Error::LegMaxUsdcExceeded);
            }
            let hints = client.get_oracle_hints();

            let usdc_token = TokenClient::new(env, usdc);
            let asset_token = TokenClient::new(env, asset);
            let usdc_before = usdc_token.balance(&zapper);
            let asset_before = asset_token.balance(&zapper);

            let neg_out = exact_out.checked_neg().ok_or(Error::MathOverflow)?;
            auth_contract_transfer(env, usdc, pool, quoted_usdc);
            client.swap(&zapper, &zapper, &zero_for_one, &neg_out, &limit, &hints);

            let usdc_spent = usdc_before
                .checked_sub(usdc_token.balance(&zapper))
                .ok_or(Error::MathOverflow)?;
            let asset_got = asset_token
                .balance(&zapper)
                .checked_sub(asset_before)
                .ok_or(Error::MathOverflow)?;

            if asset_got != exact_out {
                return Err(Error::InsufficientSwapOutput);
            }
            if usdc_spent <= 0 || usdc_spent > max_usdc {
                return Err(Error::LegMaxUsdcExceeded);
            }
            Ok(usdc_spent)
        }
        PoolRoute::Aquarius(AquariusRoute {
            pool,
            usdc_idx,
            asset_idx,
        }) => {
            let zapper = env.current_contract_address();
            let out_u128 = u128::try_from(exact_out).map_err(|_| Error::MathOverflow)?;
            let in_max_u128 = u128::try_from(max_usdc).map_err(|_| Error::MathOverflow)?;

            let usdc_token = TokenClient::new(env, usdc);
            let asset_token = TokenClient::new(env, asset);
            let usdc_before = usdc_token.balance(&zapper);
            let asset_before = asset_token.balance(&zapper);

            // Live Aquarius pools pull `in_max` first and refund unused USDC change.
            auth_contract_transfer(env, usdc, pool, max_usdc);
            AquariusPoolClient::new(env, pool).swap_strict_receive(
                &zapper,
                usdc_idx,
                asset_idx,
                &out_u128,
                &in_max_u128,
            );

            let usdc_spent = usdc_before
                .checked_sub(usdc_token.balance(&zapper))
                .ok_or(Error::MathOverflow)?;
            let asset_got = asset_token
                .balance(&zapper)
                .checked_sub(asset_before)
                .ok_or(Error::MathOverflow)?;

            if asset_got != exact_out {
                return Err(Error::InsufficientSwapOutput);
            }
            if usdc_spent <= 0 || usdc_spent > max_usdc {
                return Err(Error::LegMaxUsdcExceeded);
            }
            Ok(usdc_spent)
        }
    }
}

/// Sells **exact** `exact_in` stroops of `asset` held by `zapper` into `usdc`.
///
/// Returns the exact `USDC` received (verified via balance delta >= `min_usdc`).
pub fn swap_exact_asset_for_usdc(
    env: &Env,
    usdc: &Address,
    asset: &Address,
    route: &PoolRoute,
    exact_in: i128,
    min_usdc: i128,
) -> Result<i128, Error> {
    if exact_in <= 0 || min_usdc < 0 {
        return Err(Error::InvalidAmount);
    }
    match route {
        PoolRoute::DirectInput => {
            if exact_in < min_usdc {
                return Err(Error::LegMinUsdcNotMet);
            }
            Ok(exact_in)
        }
        PoolRoute::SushiV3(SushiV3Route {
            pool,
            usdc_is_token0,
        }) => {
            let zapper = env.current_contract_address();
            let zero_for_one = !*usdc_is_token0;
            let limit = sqrt_price_limit(env, zero_for_one);
            let client = SushiV3PoolClient::new(env, pool);
            let hints = client.get_oracle_hints();

            let usdc_token = TokenClient::new(env, usdc);
            let asset_token = TokenClient::new(env, asset);
            let usdc_before = usdc_token.balance(&zapper);
            let asset_before = asset_token.balance(&zapper);

            auth_contract_transfer(env, asset, pool, exact_in);
            client.swap(&zapper, &zapper, &zero_for_one, &exact_in, &limit, &hints);

            let asset_spent = asset_before
                .checked_sub(asset_token.balance(&zapper))
                .ok_or(Error::MathOverflow)?;
            let usdc_got = usdc_token
                .balance(&zapper)
                .checked_sub(usdc_before)
                .ok_or(Error::MathOverflow)?;

            if asset_spent != exact_in {
                return Err(Error::InsufficientSwapOutput);
            }
            if usdc_got <= 0 || usdc_got < min_usdc {
                return Err(Error::LegMinUsdcNotMet);
            }
            Ok(usdc_got)
        }
        PoolRoute::Aquarius(AquariusRoute {
            pool,
            usdc_idx,
            asset_idx,
        }) => {
            let zapper = env.current_contract_address();
            let in_u128 = u128::try_from(exact_in).map_err(|_| Error::MathOverflow)?;
            let out_min_u128 = u128::try_from(min_usdc).map_err(|_| Error::MathOverflow)?;

            let usdc_token = TokenClient::new(env, usdc);
            let asset_token = TokenClient::new(env, asset);
            let usdc_before = usdc_token.balance(&zapper);
            let asset_before = asset_token.balance(&zapper);

            auth_contract_transfer(env, asset, pool, exact_in);
            AquariusPoolClient::new(env, pool).swap(
                &zapper,
                asset_idx,
                usdc_idx,
                &in_u128,
                &out_min_u128,
            );

            let asset_spent = asset_before
                .checked_sub(asset_token.balance(&zapper))
                .ok_or(Error::MathOverflow)?;
            let usdc_got = usdc_token
                .balance(&zapper)
                .checked_sub(usdc_before)
                .ok_or(Error::MathOverflow)?;

            if asset_spent != exact_in {
                return Err(Error::InsufficientSwapOutput);
            }
            if usdc_got <= 0 || usdc_got < min_usdc {
                return Err(Error::LegMinUsdcNotMet);
            }
            Ok(usdc_got)
        }
    }
}
