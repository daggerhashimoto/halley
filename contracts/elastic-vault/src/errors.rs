use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,

    /// Amount or share count was zero or negative.
    InvalidAmount = 10,
    /// Per-asset argument length differs from the basket size.
    LengthMismatch = 11,
    /// Recipient is the vault itself, which could never spend the funds.
    InvalidRecipient = 12,
    MathOverflow = 13,
    InsufficientBalance = 14,
    InsufficientShares = 15,

    MintPaused = 20,
    /// An asset's live pool is empty, so no proportional quantity exists.
    EmptyPool = 21,
    MaxInExceeded = 22,
    MinOutNotMet = 23,
    /// Every leg of the redemption rounds down to zero.
    NothingToRedeem = 24,
    /// Collateral did not credit the vault exactly (e.g. fee-on-transfer).
    TransferMismatch = 25,
    NoClaim = 26,
    /// Basket NAV is zero, so nominal amounts cannot be converted to shares.
    ZeroNav = 27,
    /// Public `burn` would destroy shares without paying out collateral.
    UseRedeem = 28,

    InvalidBasketSize = 40,
    InvalidAssetConfig = 41,
    DuplicateAsset = 42,
    UnknownAsset = 43,
    SeedTooSmall = 44,
    /// `initialize` needs a fresh reading for every asset.
    OracleUnavailable = 45,
    PriceOutOfBounds = 46,
    InvalidMetadata = 47,

    NoPendingSnapshot = 60,
    PendingNavMismatch = 61,
    PendingExpired = 62,
}
