#![no_std]
//! Testnet-only contracts: mock collateral, a one-click basket faucet, and a
//! SEP-40 oracle with a shock simulator. None of this belongs on Mainnet.
//!
//! These are three separate contracts. See `Cargo.toml` for how a WASM build
//! selects one of them.

#[cfg(all(
    target_family = "wasm",
    any(
        all(feature = "token", feature = "faucet"),
        all(feature = "token", feature = "oracle"),
        all(feature = "faucet", feature = "oracle"),
        not(any(feature = "token", feature = "faucet", feature = "oracle")),
    )
))]
compile_error!(
    "a WASM build needs exactly one of the features `token`, `faucet`, `oracle` \
     (see `make build-wasm`)"
);

#[cfg(any(feature = "faucet", not(target_family = "wasm")))]
pub mod basket_faucet;
#[cfg(any(feature = "token", not(target_family = "wasm")))]
pub mod mock_token;
#[cfg(any(feature = "oracle", not(target_family = "wasm")))]
pub mod stress_oracle;

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const EXTEND_THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;

fn extend_instance(env: &soroban_sdk::Env) {
    env.storage()
        .instance()
        .extend_ttl(EXTEND_THRESHOLD, EXTEND_TO);
}
