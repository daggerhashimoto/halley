// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice 6-decimal mock USDC for Base Sepolia testing.
contract MockUsdc is ERC20 {
    constructor() ERC20("Mock USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function faucet(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice 18-decimal ERC-4626-like yield vault mirroring Base Morpho `STEAKUSDC`
///         (underlying = 6-decimal USDC; `convertToAssets(1e18)` returns 6-decimal USDC).
contract MockMorphoUsdcVault is ERC20, Ownable {
    MockUsdc public immutable underlying;
    /// @notice Assets (6-dec USDC) per 1e18 share. Initialized to live STEAKUSDC (~$1.112529).
    uint256 public assetsPerShare6;

    constructor(
        address _usdc,
        address _owner,
        uint256 _initialAssetsPerShare6
    ) ERC20("Mock Steakhouse USDC", "mSTEAKUSDC") Ownable(_owner) {
        underlying = MockUsdc(_usdc);
        assetsPerShare6 = _initialAssetsPerShare6;
    }

    function asset() external view returns (address) {
        return address(underlying);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return (shares * assetsPerShare6) / 1e18;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return (assets * 1e18) / assetsPerShare6;
    }

    /// @notice Testnet helper to simulate positive or negative yield accrual.
    function setAssetsPerShare6(uint256 newRate6) external onlyOwner {
        require(newRate6 > 0, "zero rate");
        assetsPerShare6 = newRate6;
    }

    /// @notice Testnet faucet: mints shares directly for bridging experiments.
    function faucet(address to, uint256 shares) external {
        _mint(to, shares);
    }
}

/// @notice Mirrors Base Spark PSM3 `IRateProviderLike` (`1e27` RAY precision).
contract MockSparkRateProvider is Ownable {
    /// @notice Initialized to live Base Spark sUSDS rate (~1.1215948e27).
    uint256 private _rateRay;

    constructor(address _owner, uint256 _initialRateRay) Ownable(_owner) {
        _rateRay = _initialRateRay;
    }

    function getConversionRate() external view returns (uint256) {
        return _rateRay;
    }

    function setConversionRate(uint256 newRateRay) external onlyOwner {
        require(newRateRay > 0, "zero rate");
        _rateRay = newRateRay;
    }
}

/// @notice 18-decimal mock `sUSDS` ERC-20 for Base Sepolia testing.
contract MockSUsds is ERC20 {
    constructor() ERC20("Mock Savings USDS", "msUSDS") {}

    function faucet(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Minimal Spark PSM3 stand-in exposing `rateProvider()` and zero-slippage `swapExactIn`.
contract MockSparkPsm3 {
    address public immutable rateProvider;
    MockUsdc public immutable usdc;
    MockSUsds public immutable susds;

    constructor(address _rateProvider, address _usdc, address _susds) {
        rateProvider = _rateProvider;
        usdc = MockUsdc(_usdc);
        susds = MockSUsds(_susds);
    }

    function previewSwapExactIn(address assetIn, address assetOut, uint256 amountIn) public view returns (uint256) {
        uint256 rate = MockSparkRateProvider(rateProvider).getConversionRate();
        if (assetIn == address(usdc) && assetOut == address(susds)) {
            return (amountIn * 1e12 * 1e27) / rate;
        }
        if (assetIn == address(susds) && assetOut == address(usdc)) {
            return (amountIn * rate) / (1e27 * 1e12);
        }
        revert("unsupported pair");
    }
}

/// @notice 18-decimal mock USD underlying (mirrors USDe / USDai).
contract MockUsd18 is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function faucet(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Configurable ERC-4626-like yield share vault supporting both 18-dec
///         (sUSDai, sUSDe) and 6-dec (Maple syrupUSDC) vaults on testnet.
contract MockErc4626Yield is ERC20, Ownable {
    address public immutable underlying;
    uint8 private immutable _vaultDecimals;
    /// @notice Underlying asset units per `10**_vaultDecimals` shares.
    uint256 public assetsPerShare;

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 vaultDecimals_,
        address underlying_,
        address owner_,
        uint256 initialAssetsPerShare_
    ) ERC20(name_, symbol_) Ownable(owner_) {
        require(vaultDecimals_ <= 18, "bad decimals");
        require(initialAssetsPerShare_ > 0, "zero rate");
        _vaultDecimals = vaultDecimals_;
        underlying = underlying_;
        assetsPerShare = initialAssetsPerShare_;
    }

    function decimals() public view override returns (uint8) {
        return _vaultDecimals;
    }

    function asset() external view returns (address) {
        return underlying;
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return (shares * assetsPerShare) / (10 ** uint256(_vaultDecimals));
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return (assets * (10 ** uint256(_vaultDecimals))) / assetsPerShare;
    }

    /// @notice Testnet helper to simulate organic yield accrual.
    function setAssetsPerShare(uint256 newRate) external onlyOwner {
        require(newRate > 0, "zero rate");
        assetsPerShare = newRate;
    }

    function faucet(address to, uint256 shares) external {
        _mint(to, shares);
    }
}
