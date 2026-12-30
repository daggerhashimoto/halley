// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import { OFTAdapter } from "@layerzerolabs/oft-evm/contracts/OFTAdapter.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

/// @title YieldOFTAdapter
/// @notice LayerZero V2 lock-and-mint OFTAdapter for 18-decimal non-rebasing
///         yield tokens on Base/Arbitrum (e.g. Morpho STEAKUSDC, Spark sUSDS).
/// @dev Overrides `sharedDecimals()` to 8 so Stellar Soroban OFT tokens can use
///      8 local decimals with zero precision loss across Stellar <-> EVM while
///      preserving up to ~184B tokens per transfer in LayerZero's uint64 wire field.
contract YieldOFTAdapter is OFTAdapter {
    uint8 public constant SHARED_DECIMALS = 8;

    constructor(
        address _token,
        address _lzEndpoint,
        address _delegate
    ) OFTAdapter(_token, _lzEndpoint, _delegate) Ownable(_delegate) {}

    /// @notice Shared wire decimals (8) matching the Soroban OFT local decimals.
    function sharedDecimals() public pure override returns (uint8) {
        return SHARED_DECIMALS;
    }
}

/// @title YieldOFTAdapter6
/// @notice LayerZero V2 lock-and-mint OFTAdapter for 6-decimal non-rebasing
///         yield tokens (e.g. Maple `syrupUSDC` on Ethereum Mainnet).
/// @dev Uses 6 shared wire decimals (`decimalConversionRate == 1`) matching a
///      Soroban `CrossChainOft` configured with `set_decimals(6)`.
contract YieldOFTAdapter6 is OFTAdapter {
    uint8 public constant SHARED_DECIMALS = 6;

    constructor(
        address _token,
        address _lzEndpoint,
        address _delegate
    ) OFTAdapter(_token, _lzEndpoint, _delegate) Ownable(_delegate) {}

    /// @notice Shared wire decimals (6) matching 6-decimal Soroban OFTs.
    function sharedDecimals() public pure override returns (uint8) {
        return SHARED_DECIMALS;
    }
}
