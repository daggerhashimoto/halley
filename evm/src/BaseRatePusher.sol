// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import { OApp, Origin, MessagingFee, MessagingReceipt } from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import { OAppOptionsType3 } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OAppOptionsType3.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

interface IERC20Decimals {
    function decimals() external view returns (uint8);
}

interface IERC4626Like {
    function decimals() external view returns (uint8);
    function asset() external view returns (address);
    function convertToAssets(uint256 shares) external view returns (uint256);
}

interface IRateProviderLike {
    /// @notice Returns the sUSDS -> USDS/USD conversion rate in 27-decimal RAY (1e27).
    function getConversionRate() external view returns (uint256);
}

interface IPsm3Like {
    function rateProvider() external view returns (address);
}

/// @title BaseRatePusher
/// @notice Permissionless LayerZero V2 OApp on Base/Arbitrum that reads live
///         share exchange rates from ERC-4626 vaults (e.g. Morpho STEAKUSDC)
///         and Spark PSM3 (`sUSDS`) and pushes a compact fixed-width payload
///         to Halley's SEP-40 `CrossChainRateOracle` on Stellar Soroban.
///
/// Wire format (big-endian, `10 + 48 * count` bytes):
///   - `version`:   uint8   = 1                (offset 0,  1 byte)
///   - `timestamp`: uint64  = block.timestamp  (offset 1,  8 bytes)
///   - `count`:     uint8   = feeds.length     (offset 9,  1 byte)
///   - for each feed `i` in `0..count`:
///       - `stellarAssetId`: bytes32           (32 bytes: Soroban C-address payload)
///       - `rate1e18`:       uint128           (16 bytes: 18-dec asset/USDC rate)
contract BaseRatePusher is OApp, OAppOptionsType3 {
    uint8 public constant PAYLOAD_VERSION = 1;
    uint16 public constant MSG_TYPE_PUSH_RATES = 1;
    uint8 public constant MAX_FEEDS = 8;

    enum RateSourceKind {
        Erc4626,
        SparkPsm3
    }

    struct RateFeed {
        bytes32 stellarAssetId;
        address source;
        RateSourceKind kind;
    }

    RateFeed[] private _feeds;

    event FeedsUpdated(uint256 count);
    event RatesPushed(
        bytes32 indexed guid,
        uint32 indexed dstEid,
        uint64 timestamp,
        uint256 count,
        address indexed caller
    );

    error EmptyFeeds();
    error TooManyFeeds(uint256 count);
    error ZeroAssetId();
    error DuplicateAssetId(bytes32 assetId);
    error ZeroSource();
    error InvalidRate(bytes32 assetId, uint256 rawRate);
    error UnsupportedDecimals(uint8 decimals);
    error SendOnlyOApp();

    constructor(address _lzEndpoint, address _delegate) OApp(_lzEndpoint, _delegate) Ownable(_delegate) {}

    /// @notice Configures the list of Base yield rate feeds pushed to Stellar.
    /// @dev Validates every feed reads a non-zero live rate at configuration time.
    function setFeeds(RateFeed[] calldata feeds_) external onlyOwner {
        uint256 len = feeds_.length;
        if (len == 0) revert EmptyFeeds();
        if (len > MAX_FEEDS) revert TooManyFeeds(len);

        delete _feeds;
        for (uint256 i = 0; i < len; i++) {
            RateFeed calldata f = feeds_[i];
            if (f.stellarAssetId == bytes32(0)) revert ZeroAssetId();
            if (f.source == address(0)) revert ZeroSource();
            for (uint256 j = 0; j < i; j++) {
                if (feeds_[j].stellarAssetId == f.stellarAssetId) {
                    revert DuplicateAssetId(f.stellarAssetId);
                }
            }
            // Fail fast if the feed interface or rate is broken.
            _readRate1e18(f);
            _feeds.push(f);
        }
        emit FeedsUpdated(len);
    }

    function feedCount() external view returns (uint256) {
        return _feeds.length;
    }

    function feedAt(uint256 index) external view returns (RateFeed memory) {
        return _feeds[index];
    }

    /// @notice Reads all configured share exchange rates normalized to 1e18.
    function readRates()
        public
        view
        returns (bytes32[] memory assetIds, uint128[] memory rates1e18, uint64 timestamp)
    {
        uint256 len = _feeds.length;
        if (len == 0) revert EmptyFeeds();

        assetIds = new bytes32[](len);
        rates1e18 = new uint128[](len);
        timestamp = uint64(block.timestamp);

        for (uint256 i = 0; i < len; i++) {
            RateFeed memory f = _feeds[i];
            assetIds[i] = f.stellarAssetId;
            rates1e18[i] = _readRate1e18(f);
        }
    }

    /// @notice Encodes the current rates into the compact wire payload consumed by Soroban.
    function encodeRates() public view returns (bytes memory payload) {
        (bytes32[] memory assetIds, uint128[] memory rates1e18, uint64 timestamp) = readRates();
        uint256 len = assetIds.length;
        payload = abi.encodePacked(PAYLOAD_VERSION, timestamp, uint8(len));
        for (uint256 i = 0; i < len; i++) {
            payload = abi.encodePacked(payload, assetIds[i], rates1e18[i]);
        }
    }

    /// @notice Quotes the native ETH fee to push current rates to `_dstEid` (e.g. Stellar 30600 / 40600).
    function quotePushRates(
        uint32 _dstEid,
        bytes calldata _extraOptions
    ) external view returns (MessagingFee memory) {
        bytes memory payload = encodeRates();
        bytes memory options = combineOptions(_dstEid, MSG_TYPE_PUSH_RATES, _extraOptions);
        return _quote(_dstEid, payload, options, false);
    }

    /// @notice Permissionlessly pushes current on-chain rates to Stellar.
    /// @dev `msg.value` must cover the LayerZero native fee; any excess is refunded to `msg.sender`.
    function pushRates(
        uint32 _dstEid,
        bytes calldata _extraOptions
    ) external payable returns (MessagingReceipt memory receipt) {
        bytes memory payload = encodeRates();
        bytes memory options = combineOptions(_dstEid, MSG_TYPE_PUSH_RATES, _extraOptions);
        receipt = _lzSend(_dstEid, payload, options, MessagingFee(msg.value, 0), payable(msg.sender));
        emit RatesPushed(receipt.guid, _dstEid, uint64(block.timestamp), _feeds.length, msg.sender);
    }

    function _readRate1e18(RateFeed memory f) internal view returns (uint128) {
        uint256 rate1e18;
        if (f.kind == RateSourceKind.Erc4626) {
            IERC4626Like vault = IERC4626Like(f.source);
            uint8 vaultDec = vault.decimals();
            uint8 assetDec = IERC20Decimals(vault.asset()).decimals();
            if (vaultDec > 30 || assetDec > 18) revert UnsupportedDecimals(assetDec > 18 ? assetDec : vaultDec);

            uint256 assetsPerShare = vault.convertToAssets(10 ** uint256(vaultDec));
            rate1e18 = assetsPerShare * (10 ** uint256(18 - assetDec));
        } else {
            address rp = IPsm3Like(f.source).rateProvider();
            uint256 rayRate = IRateProviderLike(rp).getConversionRate();
            // Convert 1e27 RAY -> 1e18 WAD (floor division).
            rate1e18 = rayRate / 1e9;
        }

        if (rate1e18 == 0 || rate1e18 > type(uint128).max) {
            revert InvalidRate(f.stellarAssetId, rate1e18);
        }
        return uint128(rate1e18);
    }

    function _lzReceive(Origin calldata, bytes32, bytes calldata, address, bytes calldata) internal pure override {
        revert SendOnlyOApp();
    }
}
