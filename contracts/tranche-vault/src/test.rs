//! Unit, adversarial, property and compiled-WASM tests.
//!
//! eUSD and weUSD are the compiled V1 contracts, except in the random sequences
//! (native, for speed) and where a test scripts its own collateral.

mod breaker;
mod budget;
mod common;
mod epoch;
mod known_risks;
mod math;
mod properties;
mod scripted;
mod settlement;
mod setup;
mod token;
mod trading;
