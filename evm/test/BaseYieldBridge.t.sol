// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import { Test } from "forge-std/Test.sol";
import { MessagingParams, MessagingFee, MessagingReceipt } from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import { SendParam, OFTReceipt } from "@layerzerolabs/oft-evm/contracts/interfaces/IOFT.sol";
import { OptionsBuilder } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OptionsBuilder.sol";
import { EnforcedOptionParam } from "@layerzerolabs/oapp-evm/contracts/oapp/interfaces/IOAppOptionsType3.sol";
import { Origin } from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";

import { YieldOFTAdapter, YieldOFTAdapter6 } from "../src/YieldOFTAdapter.sol";
import { BaseRatePusher } from "../src/BaseRatePusher.sol";
import {
    MockUsdc,
    MockUsd18,
    MockErc4626Yield,
    MockMorphoUsdcVault,
    MockSparkRateProvider,
    MockSUsds,
    MockSparkPsm3
} from "../src/mocks/MockBaseYield.sol";

/// @notice Lightweight LayerZero V2 Endpoint stand-in that records exact outgoing
///         wire payloads, options, fees, and delegates for unit/codec verification.
contract MockEndpointV2 {
    uint32 public immutable eid;
    uint256 public fixedNativeFee = 0.0005 ether;
    uint64 public nonce;

    mapping(address => address) public delegates;

    MessagingParams public lastParams;
    address public lastSender;
    bytes32 public lastGuid;

    constructor(uint32 _eid) {
        eid = _eid;
    }

    function setDelegate(address _delegate) external {
        delegates[msg.sender] = _delegate;
    }

    function quote(MessagingParams calldata, address) external view returns (MessagingFee memory) {
        return MessagingFee(fixedNativeFee, 0);
    }

    function send(
        MessagingParams calldata _params,
        address _refundAddress
    ) external payable returns (MessagingReceipt memory receipt) {
        require(msg.value >= fixedNativeFee, "insufficient native fee");
        nonce += 1;
        bytes32 guid = keccak256(abi.encodePacked(eid, msg.sender, _params.dstEid, _params.receiver, nonce));
        lastParams = _params;
        lastSender = msg.sender;
        lastGuid = guid;

        uint256 excess = msg.value - fixedNativeFee;
        if (excess > 0) {
            (bool ok,) = _refundAddress.call{ value: excess }("");
            require(ok, "refund failed");
        }
        return MessagingReceipt(guid, nonce, MessagingFee(fixedNativeFee, 0));
    }

    function deliver(address oapp, Origin calldata origin, bytes32 guid, bytes calldata message) external {
        (bool ok, bytes memory err) = oapp.call(
            abi.encodeWithSignature(
                "lzReceive((uint32,bytes32,uint64),bytes32,bytes,address,bytes)",
                origin,
                guid,
                message,
                address(this),
                bytes("")
            )
        );
        if (!ok) {
            assembly {
                revert(add(err, 32), mload(err))
            }
        }
    }
}

contract BaseYieldBridgeTest is Test {
    using OptionsBuilder for bytes;

    uint32 constant BASE_SEPOLIA_EID = 40245;
    uint32 constant STELLAR_TESTNET_EID = 40600;

    bytes32 constant STELLAR_OFT_STEAK = bytes32(uint256(0x1111111111111111111111111111111111111111111111111111111111111111));
    bytes32 constant STELLAR_OFT_SUSDS = bytes32(uint256(0x2222222222222222222222222222222222222222222222222222222222222222));
    bytes32 constant STELLAR_ORACLE = bytes32(uint256(0x3333333333333333333333333333333333333333333333333333333333333333));
    bytes32 constant STELLAR_RECIPIENT = bytes32(uint256(0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa));

    MockEndpointV2 endpoint;
    MockUsdc usdc;
    MockMorphoUsdcVault steakVault;
    MockSparkRateProvider rateProvider;
    MockSUsds susds;
    MockSparkPsm3 psm3;

    YieldOFTAdapter steakAdapter;
    YieldOFTAdapter susdsAdapter;
    BaseRatePusher pusher;

    address owner = address(0xA11CE);
    address user = address(0xB0B);

    function setUp() public {
        vm.warp(1_798_600_000);
        endpoint = new MockEndpointV2(BASE_SEPOLIA_EID);
        usdc = new MockUsdc();
        // Match live Base Mainnet rates probed Dec 30, 2026:
        // STEAKUSDC = 1.112529 USDC/share (6 dec), sUSDS = 1.121594816717954563119540728 RAY (1e27)
        steakVault = new MockMorphoUsdcVault(address(usdc), owner, 1_112_529);
        rateProvider = new MockSparkRateProvider(owner, 1_121_594_816_717_954_563_119_540_728);
        susds = new MockSUsds();
        psm3 = new MockSparkPsm3(address(rateProvider), address(usdc), address(susds));

        vm.startPrank(owner);
        steakAdapter = new YieldOFTAdapter(address(steakVault), address(endpoint), owner);
        susdsAdapter = new YieldOFTAdapter(address(susds), address(endpoint), owner);
        pusher = new BaseRatePusher(address(endpoint), owner);

        steakAdapter.setPeer(STELLAR_TESTNET_EID, STELLAR_OFT_STEAK);
        susdsAdapter.setPeer(STELLAR_TESTNET_EID, STELLAR_OFT_SUSDS);
        pusher.setPeer(STELLAR_TESTNET_EID, STELLAR_ORACLE);

        bytes memory oftOpts = OptionsBuilder.newOptions().addExecutorLzReceiveOption(250_000, 0);
        EnforcedOptionParam[] memory oftEnforced = new EnforcedOptionParam[](1);
        oftEnforced[0] = EnforcedOptionParam(STELLAR_TESTNET_EID, 1, oftOpts);
        steakAdapter.setEnforcedOptions(oftEnforced);
        susdsAdapter.setEnforcedOptions(oftEnforced);

        bytes memory rateOpts = OptionsBuilder.newOptions().addExecutorLzReceiveOption(300_000, 0);
        EnforcedOptionParam[] memory rateEnforced = new EnforcedOptionParam[](1);
        rateEnforced[0] = EnforcedOptionParam(STELLAR_TESTNET_EID, pusher.MSG_TYPE_PUSH_RATES(), rateOpts);
        pusher.setEnforcedOptions(rateEnforced);

        BaseRatePusher.RateFeed[] memory feeds = new BaseRatePusher.RateFeed[](2);
        feeds[0] = BaseRatePusher.RateFeed({
            stellarAssetId: STELLAR_OFT_STEAK,
            source: address(steakVault),
            kind: BaseRatePusher.RateSourceKind.Erc4626
        });
        feeds[1] = BaseRatePusher.RateFeed({
            stellarAssetId: STELLAR_OFT_SUSDS,
            source: address(psm3),
            kind: BaseRatePusher.RateSourceKind.SparkPsm3
        });
        pusher.setFeeds(feeds);
        vm.stopPrank();

        vm.deal(user, 1 ether);
    }

    function testOftAdapterSharedDecimalsAndWireEncoding() public {
        assertEq(steakAdapter.sharedDecimals(), 8);
        assertEq(steakAdapter.decimalConversionRate(), 1e10);

        // Mint 100.12345678 shares + 987654321 wei dust -> dust below 1e10 wei is trimmed.
        uint256 rawAmount = 100_12345678 * 1e10 + 987_654_321;
        uint256 cleanAmount = 100_12345678 * 1e10;
        steakVault.faucet(user, rawAmount);

        SendParam memory sp = SendParam({
            dstEid: STELLAR_TESTNET_EID,
            to: STELLAR_RECIPIENT,
            amountLD: rawAmount,
            minAmountLD: cleanAmount,
            extraOptions: "",
            composeMsg: "",
            oftCmd: ""
        });

        MessagingFee memory fee = steakAdapter.quoteSend(sp, false);
        assertEq(fee.nativeFee, 0.0005 ether);

        vm.startPrank(user);
        steakVault.approve(address(steakAdapter), rawAmount);
        (, OFTReceipt memory receipt) = steakAdapter.send{ value: fee.nativeFee }(sp, fee, user);
        vm.stopPrank();

        assertEq(receipt.amountSentLD, cleanAmount);
        assertEq(receipt.amountReceivedLD, cleanAmount);
        assertEq(steakVault.balanceOf(address(steakAdapter)), cleanAmount);
        assertEq(steakVault.balanceOf(user), 987_654_321);

        // Verify exact 40-byte LayerZero OFTMsgCodec payload: sendTo[32] || uint64(amountSD)[8]
        (uint32 dstEid, bytes32 receiver, bytes memory message,,) = endpoint.lastParams();
        assertEq(dstEid, STELLAR_TESTNET_EID);
        assertEq(receiver, STELLAR_OFT_STEAK);
        assertEq(message.length, 40);
        bytes memory expected = abi.encodePacked(STELLAR_RECIPIENT, uint64(100_12345678));
        assertEq(message, expected);
    }

    function testOftAdapterUnlockFromStellar() public {
        // First lock 50 shares into adapter.
        uint256 locked = 50 * 1e18;
        steakVault.faucet(user, locked);
        vm.startPrank(user);
        steakVault.approve(address(steakAdapter), locked);
        SendParam memory sp = SendParam({
            dstEid: STELLAR_TESTNET_EID,
            to: STELLAR_RECIPIENT,
            amountLD: locked,
            minAmountLD: locked,
            extraOptions: "",
            composeMsg: "",
            oftCmd: ""
        });
        MessagingFee memory fee = steakAdapter.quoteSend(sp, false);
        steakAdapter.send{ value: fee.nativeFee }(sp, fee, user);
        vm.stopPrank();
        assertEq(steakVault.balanceOf(user), 0);

        // Simulate Stellar OFT burning 25.5 shares (25_50000000 in 8-dec SD) back to `user`.
        bytes memory inboundMsg = abi.encodePacked(bytes32(uint256(uint160(user))), uint64(25_50000000));
        Origin memory origin = Origin(STELLAR_TESTNET_EID, STELLAR_OFT_STEAK, 1);
        endpoint.deliver(address(steakAdapter), origin, keccak256("stellar-burn-1"), inboundMsg);

        assertEq(steakVault.balanceOf(user), 255 * 1e17);
        assertEq(steakVault.balanceOf(address(steakAdapter)), 245 * 1e17);
    }

    function testRatePusherReadsAndEncodesExactSorobanPayload() public {
        (bytes32[] memory ids, uint128[] memory rates, uint64 ts) = pusher.readRates();
        assertEq(ts, 1_798_600_000);
        assertEq(ids.length, 2);
        assertEq(ids[0], STELLAR_OFT_STEAK);
        assertEq(ids[1], STELLAR_OFT_SUSDS);
        // 1_112_529 (6 dec) * 1e12 = 1.112529e18
        assertEq(rates[0], 1_112_529_000_000_000_000);
        // 1_121_594_816_717_954_563_119_540_728 / 1e9 = 1.121594816717954563e18
        assertEq(rates[1], 1_121_594_816_717_954_563);

        bytes memory expectedPayload = abi.encodePacked(
            uint8(1),
            uint64(1_798_600_000),
            uint8(2),
            STELLAR_OFT_STEAK,
            uint128(1_112_529_000_000_000_000),
            STELLAR_OFT_SUSDS,
            uint128(1_121_594_816_717_954_563)
        );
        assertEq(expectedPayload.length, 106);
        assertEq(pusher.encodeRates(), expectedPayload);

        // Permissionless push by non-owner `user` with excess ETH refunded cleanly.
        MessagingFee memory fee = pusher.quotePushRates(STELLAR_TESTNET_EID, "");
        uint256 beforeBal = user.balance;
        vm.prank(user);
        pusher.pushRates{ value: fee.nativeFee + 0.001 ether }(STELLAR_TESTNET_EID, "");
        assertEq(beforeBal - user.balance, fee.nativeFee);

        (uint32 dstEid, bytes32 receiver, bytes memory sentMsg,,) = endpoint.lastParams();
        assertEq(dstEid, STELLAR_TESTNET_EID);
        assertEq(receiver, STELLAR_ORACLE);
        assertEq(sentMsg, expectedPayload);
    }

    function testRatePusherRejectsInboundAndBadFeeds() public {
        Origin memory origin = Origin(STELLAR_TESTNET_EID, STELLAR_ORACLE, 1);
        vm.expectRevert(BaseRatePusher.SendOnlyOApp.selector);
        endpoint.deliver(address(pusher), origin, keccak256("inbound"), hex"01");

        // Duplicate stellarAssetId is rejected at config time.
        BaseRatePusher.RateFeed[] memory dup = new BaseRatePusher.RateFeed[](2);
        dup[0] = BaseRatePusher.RateFeed(STELLAR_OFT_STEAK, address(steakVault), BaseRatePusher.RateSourceKind.Erc4626);
        dup[1] = BaseRatePusher.RateFeed(STELLAR_OFT_STEAK, address(psm3), BaseRatePusher.RateSourceKind.SparkPsm3);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(BaseRatePusher.DuplicateAssetId.selector, STELLAR_OFT_STEAK));
        pusher.setFeeds(dup);
    }

    function testOftAdapter6AndMultiDecimalRatePusher() public {
        bytes32 idSusdai = bytes32(uint256(0x4444));
        bytes32 idSusde = bytes32(uint256(0x5555));
        bytes32 idSyrup = bytes32(uint256(0x6666));

        MockUsd18 usd18 = new MockUsd18("Mock USD18", "mUSD18");
        MockErc4626Yield susdai = new MockErc4626Yield(
            "Mock sUSDai", "msUSDai", 18, address(usd18), owner, 1_134_136_035_243_714_200
        );
        MockErc4626Yield susde = new MockErc4626Yield(
            "Mock sUSDe", "msUSDe", 18, address(usd18), owner, 1_266_233_296_026_906_137
        );
        MockErc4626Yield syrup = new MockErc4626Yield(
            "Mock syrupUSDC", "msyrupUSDC", 6, address(usdc), owner, 1_200_544
        );

        vm.startPrank(owner);
        YieldOFTAdapter6 syrupAdapter = new YieldOFTAdapter6(address(syrup), address(endpoint), owner);
        assertEq(syrupAdapter.sharedDecimals(), 6);
        assertEq(syrupAdapter.decimalConversionRate(), 1);
        syrupAdapter.setPeer(STELLAR_TESTNET_EID, idSyrup);

        bytes memory oftOpts = OptionsBuilder.newOptions().addExecutorLzReceiveOption(250_000, 0);
        EnforcedOptionParam[] memory oftEnforced = new EnforcedOptionParam[](1);
        oftEnforced[0] = EnforcedOptionParam(STELLAR_TESTNET_EID, 1, oftOpts);
        syrupAdapter.setEnforcedOptions(oftEnforced);

        BaseRatePusher multiPusher = new BaseRatePusher(address(endpoint), owner);
        multiPusher.setPeer(STELLAR_TESTNET_EID, STELLAR_ORACLE);
        BaseRatePusher.RateFeed[] memory feeds = new BaseRatePusher.RateFeed[](3);
        feeds[0] = BaseRatePusher.RateFeed(idSusdai, address(susdai), BaseRatePusher.RateSourceKind.Erc4626);
        feeds[1] = BaseRatePusher.RateFeed(idSusde, address(susde), BaseRatePusher.RateSourceKind.Erc4626);
        feeds[2] = BaseRatePusher.RateFeed(idSyrup, address(syrup), BaseRatePusher.RateSourceKind.Erc4626);
        multiPusher.setFeeds(feeds);
        vm.stopPrank();

        // 6-decimal syrupUSDC bridges 1:1 with zero precision loss.
        uint256 amt6 = 123_456_789; // 123.456789 syrupUSDC
        syrup.faucet(user, amt6);
        SendParam memory sp = SendParam(STELLAR_TESTNET_EID, STELLAR_RECIPIENT, amt6, amt6, "", "", "");
        MessagingFee memory fee = syrupAdapter.quoteSend(sp, false);
        vm.startPrank(user);
        syrup.approve(address(syrupAdapter), amt6);
        (, OFTReceipt memory rcpt) = syrupAdapter.send{ value: fee.nativeFee }(sp, fee, user);
        vm.stopPrank();
        assertEq(rcpt.amountSentLD, amt6);
        (, , bytes memory msgBytes,,) = endpoint.lastParams();
        assertEq(msgBytes, abi.encodePacked(STELLAR_RECIPIENT, uint64(amt6)));

        // BaseRatePusher normalizes both 18-dec (sUSDai/sUSDe) and 6-dec (syrupUSDC) to exact 1e18!
        (, uint128[] memory rates,) = multiPusher.readRates();
        assertEq(rates[0], 1_134_136_035_243_714_200);
        assertEq(rates[1], 1_266_233_296_026_906_137);
        assertEq(rates[2], 1_200_544_000_000_000_000);
    }
}
