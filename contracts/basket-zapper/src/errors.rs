use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidRouteLength = 2,
    InvalidRouteConfig = 3,
    InvalidParamLength = 4,
    InvalidUser = 5,
    InvalidVaultConfig = 6,
    TrancheNotConfigured = 7,
    Paused = 8,
    DeadlineExpired = 9,
    LegMaxUsdcExceeded = 10,
    MaxUsdcExceeded = 11,
    InsufficientSwapOutput = 12,
    LegMinUsdcNotMet = 13,
    MinUsdcNotMet = 14,
    MinTargetOutNotMet = 15,
    PartialRedemption = 16,
    MathOverflow = 17,
}
