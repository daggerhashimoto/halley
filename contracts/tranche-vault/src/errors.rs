use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,

    /// Amount or share count was zero or negative.
    InvalidAmount = 10,
    /// Recipient is the vault itself, which could never spend the funds.
    InvalidRecipient = 11,
    MathOverflow = 12,
    InsufficientBalance = 13,
    InsufficientShares = 14,

    /// eUSD is not `Live`: its valuation is partial or its breaker has tripped.
    UnderlyingValuationNotLive = 20,
    /// The operation would leave less than 115% collateral behind sUSD.
    CollateralRatioTooLow = 21,
    /// Collateral no longer covers sUSD, so new sUSD cannot be issued at par.
    SeniorInsolvent = 22,
    /// Junior NAV is zero, so xBASKET has no price to mint or redeem at.
    JuniorInsolvent = 23,
    /// The amount is too small to produce any output.
    ZeroOutput = 24,
    MinOutNotMet = 25,
    /// weUSD did not credit the vault exactly.
    TransferMismatch = 26,
    /// sUSD is worth zero, so nominal amounts cannot be converted to shares.
    ZeroNav = 27,
    /// Public `burn` would destroy shares without paying out collateral.
    UseRedeem = 28,
    /// sUSD is owed gains that the collateral ratio is too low to pay, and new sUSD
    /// would take a part of them.
    SeniorYieldOwed = 29,

    SeedTooSmall = 40,
    InvalidMetadata = 41,
    InvalidYieldShare = 42,
}
