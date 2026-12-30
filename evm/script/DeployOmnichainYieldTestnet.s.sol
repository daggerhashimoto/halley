// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import { Script, console2 } from "forge-std/Script.sol";
import { OptionsBuilder } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OptionsBuilder.sol";
import { EnforcedOptionParam } from "@layerzerolabs/oapp-evm/contracts/oapp/interfaces/IOAppOptionsType3.sol";

import { YieldOFTAdapter, YieldOFTAdapter6 } from "../src/YieldOFTAdapter.sol";
import { BaseRatePusher } from "../src/BaseRatePusher.sol";
import { MockUsdc, MockUsd18, MockErc4626Yield } from "../src/mocks/MockBaseYield.sol";

/// @notice Deploys the 3-asset Tranched Omnichain Yield EVM Testnet stack
///         on Arbitrum Sepolia (EID 40231 -> Stellar Testnet EID 40600):
///           1. sUSDai    (18-dec ERC-4626, live rate $1.13413604, YieldOFTAdapter  8-dec)
///           2. sUSDe     (18-dec ERC-4626, live rate $1.26623330, YieldOFTAdapter  8-dec)
///           3. syrupUSDC ( 6-dec ERC-4626, live rate $1.20054400, YieldOFTAdapter6 6-dec)
///         plus a single 3-feed `BaseRatePusher` relaying all 3 rates in one LZ V2 message.
contract DeployOmnichainYieldTestnet is Script {
    using OptionsBuilder for bytes;

    address constant DEFAULT_ENDPOINT = 0x6EDCE65403992e310A62460808c4b910D972f10f;
    uint32 constant DEFAULT_STELLAR_TESTNET_EID = 40600;

    struct Deployed {
        address usdc6;
        address usd18;
        address susdaiVault;
        address susdeVault;
        address syrupVault;
        address susdaiAdapter;
        address susdeAdapter;
        address syrupAdapter;
        address pusher;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address lzEndpoint = vm.envOr("LZ_ENDPOINT", DEFAULT_ENDPOINT);
        uint32 stellarEid = uint32(vm.envOr("STELLAR_EID", uint256(DEFAULT_STELLAR_TESTNET_EID)));

        vm.startBroadcast(pk);

        Deployed memory d = _deployCore(deployer, lzEndpoint);
        _configureOApps(
            d,
            stellarEid,
            vm.envOr("STELLAR_OFT_SUSDAI", bytes32(0)),
            vm.envOr("STELLAR_OFT_SUSDE", bytes32(0)),
            vm.envOr("STELLAR_OFT_SYRUP", bytes32(0)),
            vm.envOr("STELLAR_ORACLE", bytes32(0))
        );

        // Mint 10,000 share tokens of each vault to deployer for live bridging & DEX seeding.
        MockErc4626Yield(d.susdaiVault).faucet(deployer, 10_000 * 1e18);
        MockErc4626Yield(d.susdeVault).faucet(deployer, 10_000 * 1e18);
        MockErc4626Yield(d.syrupVault).faucet(deployer, 10_000 * 1e6);

        vm.stopBroadcast();

        console2.log("deployer:", deployer);
        console2.log("lzEndpoint:", lzEndpoint);
        console2.log("mockUsdc6:", d.usdc6);
        console2.log("mockUsd18:", d.usd18);
        console2.log("mockSusdaiVault:", d.susdaiVault);
        console2.log("mockSusdeVault:", d.susdeVault);
        console2.log("mockSyrupVault:", d.syrupVault);
        console2.log("susdaiAdapter:", d.susdaiAdapter);
        console2.log("susdeAdapter:", d.susdeAdapter);
        console2.log("syrupAdapter:", d.syrupAdapter);
        console2.log("ratePusher:", d.pusher);
    }

    function _deployCore(address deployer, address lzEndpoint) internal returns (Deployed memory d) {
        d.usdc6 = address(new MockUsdc());
        d.usd18 = address(new MockUsd18("Mock USD18", "mUSD18"));

        // Match live Mainnet exchange rates queried Dec 30, 2026:
        d.susdaiVault = address(
            new MockErc4626Yield(
                "Mock USD.AI sUSDai", "msUSDai", 18, d.usd18, deployer, 1_134_136_035_243_714_200
            )
        );
        d.susdeVault = address(
            new MockErc4626Yield(
                "Mock Ethena sUSDe", "msUSDe", 18, d.usd18, deployer, 1_266_233_296_026_906_137
            )
        );
        d.syrupVault = address(
            new MockErc4626Yield(
                "Mock Maple syrupUSDC", "msyrupUSDC", 6, d.usdc6, deployer, 1_200_544
            )
        );

        d.susdaiAdapter = address(new YieldOFTAdapter(d.susdaiVault, lzEndpoint, deployer));
        d.susdeAdapter = address(new YieldOFTAdapter(d.susdeVault, lzEndpoint, deployer));
        d.syrupAdapter = address(new YieldOFTAdapter6(d.syrupVault, lzEndpoint, deployer));
        d.pusher = address(new BaseRatePusher(lzEndpoint, deployer));
    }

    function _configureOApps(
        Deployed memory d,
        uint32 stellarEid,
        bytes32 stellarSusdai,
        bytes32 stellarSusde,
        bytes32 stellarSyrup,
        bytes32 stellarOracle
    ) internal {
        bytes memory oftOpts = OptionsBuilder.newOptions().addExecutorLzReceiveOption(300_000, 0);
        EnforcedOptionParam[] memory oftEnforced = new EnforcedOptionParam[](1);
        oftEnforced[0] = EnforcedOptionParam(stellarEid, 1, oftOpts);
        YieldOFTAdapter(d.susdaiAdapter).setEnforcedOptions(oftEnforced);
        YieldOFTAdapter(d.susdeAdapter).setEnforcedOptions(oftEnforced);
        YieldOFTAdapter6(d.syrupAdapter).setEnforcedOptions(oftEnforced);

        BaseRatePusher pusher = BaseRatePusher(d.pusher);
        bytes memory rateOpts = OptionsBuilder.newOptions().addExecutorLzReceiveOption(400_000, 0);
        EnforcedOptionParam[] memory rateEnforced = new EnforcedOptionParam[](1);
        rateEnforced[0] = EnforcedOptionParam(stellarEid, pusher.MSG_TYPE_PUSH_RATES(), rateOpts);
        pusher.setEnforcedOptions(rateEnforced);

        if (stellarSusdai != bytes32(0)) YieldOFTAdapter(d.susdaiAdapter).setPeer(stellarEid, stellarSusdai);
        if (stellarSusde != bytes32(0)) YieldOFTAdapter(d.susdeAdapter).setPeer(stellarEid, stellarSusde);
        if (stellarSyrup != bytes32(0)) YieldOFTAdapter6(d.syrupAdapter).setPeer(stellarEid, stellarSyrup);
        if (stellarOracle != bytes32(0)) pusher.setPeer(stellarEid, stellarOracle);

        if (stellarSusdai != bytes32(0) && stellarSusde != bytes32(0) && stellarSyrup != bytes32(0)) {
            BaseRatePusher.RateFeed[] memory feeds = new BaseRatePusher.RateFeed[](3);
            feeds[0] = BaseRatePusher.RateFeed(stellarSusdai, d.susdaiVault, BaseRatePusher.RateSourceKind.Erc4626);
            feeds[1] = BaseRatePusher.RateFeed(stellarSusde, d.susdeVault, BaseRatePusher.RateSourceKind.Erc4626);
            feeds[2] = BaseRatePusher.RateFeed(stellarSyrup, d.syrupVault, BaseRatePusher.RateSourceKind.Erc4626);
            pusher.setFeeds(feeds);
        }
    }
}
