# Omnichain Yield Architecture & LayerZero V2 Rails

Stellar's native RWA ecosystem has strong institutional credit (`deJAAA`, `deJTRSY`, `CETES`, `XAUM`) but limited native DeFi carry venues. Halley's **Omnichain Yield** vault (`hyUSD` / `hYIELD` / `syUSD` / `xYIELD`) brings non-rebasing ERC-4626 yield shares from EVM chains onto Stellar over **LayerZero V2** while keeping yield accrual on the source chain.

Because every bridged OFT (`CrossChainOft`) is a non-rebasing, exact-transfer SEP-41 token and `CrossChainRateOracle` implements the standard SEP-40 `PriceFeed` interface, the bridged assets plug into `ElasticVault` and `TrancheVault` with **zero changes to core vault accounting or Lean invariants**.

---

## 1. Basket Design: 100% Organic Yield (0% Reward Subsidies)

Rather than including Merkl- or token-incentivized pools whose headline APY collapses when emissions end, Omnichain Yield combines four uncorrelated, 100% organic base-yield engines (`apyReward = 0`):

| Weight | Stellar Token | Decimals | Source Asset & Yield Mechanism | Bridge / Oracle Rail |
| --- | --- | --- | --- | --- |
| **30%** | `hSUSDAI` | `8` | USD.AI `sUSDai` (Arbitrum): GPU infrastructure credit + T-bill reserve | `YieldOFTAdapter` (8d wire) + `CrossChainRateOracle` |
| **25%** | `hSUSDE` | `8` | Ethena `sUSDe` (Ethereum): delta-neutral perpetual funding carry | `YieldOFTAdapter` (8d wire) + `CrossChainRateOracle` |
| **25%** | `hSYRUPUSDC` | `6` | Maple `syrupUSDC` (Ethereum): overcollateralized institutional crypto loans | `YieldOFTAdapter6` (6d lossless wire) + `CrossChainRateOracle` |
| **20%** | `deJAAA` | `18` | Centrifuge Janus Henderson AAA CLOs (native Stellar DeRWA) | Native Stellar (zero bridge risk) + `StressOracle` / RedStone |

### Why 75% Senior Yield Share (`senior_yield_share_bps = 7500`)

At 30-day organic base rates observed on DefiLlama (`7.35%` `sUSDai`, `5.19%` `sUSDe`, `5.03%` `syrupUSDC`, `4.77%` `deJAAA`), the blended basket earns **5.71% APY**. With `TrancheVault::set_senior_yield_share_bps(7500)` at 125% coverage (`4:1` senior-to-junior ratio):
- **`syUSD` (Senior):** `0.75 * 5.71% = 4.28%` with a 20% junior first-loss cushion.
- **`xYIELD` (Junior):** `5.71% * (1 + 0.25 * 4) = 11.42%` (rising toward `~15.2%` near the `115%` coverage floor).

Raising the senior share from All-Weather's `65%` to `75%` makes `syUSD` competitive with T-bill yields while still giving `xYIELD` 2× organic leverage without relying on token emissions.

---

## 2. Value Bridge: `YieldOFTAdapter` / `YieldOFTAdapter6` <-> `CrossChainOft`

### Lock-and-Mint Flow

1. **EVM -> Stellar:** A user (or market maker / liquidity provider) locks ERC-4626 share tokens in `YieldOFTAdapter` (or `YieldOFTAdapter6`) on EVM and invokes LayerZero V2 `send(...)`. Once the configured DVN verifies the packet on Stellar's `EndpointV2`, the Executor (or any permissionless caller) invokes `CrossChainOft::lz_receive`, which calls `EndpointV2::clear` (enforcing authenticity and replay protection) and mints exact 1:1 wrapped shares on Stellar.
2. **Stellar -> EVM:** Calling `CrossChainOft::send` burns the Stellar OFT shares, transfers the native XLM LayerZero fee to `EndpointV2`, and dispatches the OFT message back to the peered EVM adapter, which unlocks the underlying ERC-4626 shares to the EVM recipient. Public SEP-41 `burn`/`burn_from` panic with `Error::UseBridgeSend (10)` so bridged backing cannot be stranded.

### Handling Mixed EVM Decimals (18-Dec vs. 6-Dec Lossless)

LayerZero V2 OFT wire messages encode `amountSD` as a `uint64` (`max = 18,446,744,073,709,551,615`).

| Asset Class | EVM Local Decimals | EVM Adapter | Wire `sharedDecimals` | Stellar `CrossChainOft` Decimals | Conversion Rate | Max Single Transfer |
| --- | --- | --- | --- | --- | --- | --- |
| `sUSDai`, `sUSDe` | `18` | `YieldOFTAdapter` | `8` | `8` (default) | `10^10` (dust removed on EVM) | `~184.4B` tokens |
| Maple `syrupUSDC` | `6` | `YieldOFTAdapter6` | `6` | `6` (`set_decimals(6)` pre-mint) | `1` (100% lossless) | `~18.4T` tokens |

`CrossChainOft::set_decimals(decimals)` accepts `6..=8` once before the first mint (`DataKey::DecimalsLocked`), permanently pinning `shared_decimals() == decimals()` and `decimal_conversion_rate() == 1`.

### Recipient Routing on Soroban

Because Soroban distinguishes Ed25519 accounts (`G...`) from contract IDs (`C...`) at the address-tag level even though both carry a 32-byte payload:
- Composed OFT messages (`compose_msg` non-empty) automatically decode `send_to` as `AddressPayload::ContractIdHash` and invoke `EndpointV2::send_compose`.
- Plain OFT transfers decode `send_to` as `AddressPayload::AccountIdPublicKeyEd25519`, unless `send_to` was explicitly whitelisted via `set_contract_recipient(bytes32, true)`.

---

## 3. Rate Oracle Bridge: `BaseRatePusher` -> `CrossChainRateOracle`

Because ERC-4626 share tokens appreciate on EVM (`convertToAssets(1 share)` grows monotonically with organic yield while share balances stay constant), Stellar needs a verifiable feed of each asset's live share-to-USD exchange rate.

### EVM Side (`evm/src/BaseRatePusher.sol`)

`BaseRatePusher` is a send-only LayerZero V2 `OApp` (`OAppOptionsType3`) supporting up to `MAX_FEEDS = 8` feeds across two source kinds:
- **`RateSourceKind.Erc4626`:** Reads `vault.decimals()`, `IERC20Decimals(vault.asset()).decimals()`, and `vault.convertToAssets(10^vaultDec)`, normalizing to 18-decimal WAD:
  ```solidity
  rate1e18 = vault.convertToAssets(10 ** vaultDec) * (10 ** (18 - assetDec));
  ```
- **`RateSourceKind.SparkPsm3`:** Reads `IPsm3Like(source).rateProvider().getConversionRate()` (27-decimal RAY) and scales to WAD via `rayRate / 1e9`.

Anyone may call `pushRates(dstEid, extraOptions)` permissionlessly by supplying `quotePushRates(dstEid, extraOptions).nativeFee`.

### Wire Format (`10 + 48 * count` Bytes, Big-Endian)

```text
Offset  Size   Field             Description
------  ----   -----             -----------
0       1 B    version           uint8 = 1 (PAYLOAD_VERSION)
1       8 B    timestamp         uint64 = EVM block.timestamp (unix seconds)
9       1 B    count             uint8 = number of feeds (1..=8)
For each feed i in 0..count (offset = 10 + 48*i):
+0      32 B   stellarAssetId    bytes32 = Soroban ContractIdHash of Stellar OFT (C...)
+32     16 B   rate1e18          uint128 = asset-per-share exchange rate in 1e18 WAD
```

For 3 assets (`hSUSDAI`, `hSUSDE`, `hSYRUPUSDC`), the entire LayerZero V2 message payload is **154 bytes**.

### Stellar Side (`contracts/cross-chain-oracle/src/lib.rs`)

`CrossChainRateOracle` implements both `ILayerZeroReceiver` and SEP-40 `PriceFeed`:
1. **`lz_receive`:** Verifies `origin.sender == Peer(origin.src_eid)`, clears the packet through `EndpointV2::clear`, decodes the batch, and for each entry checks:
   - Asset is registered (`DataKey::AssetById(asset_id)`).
   - `min_rate_1e18 <= rate_1e18 <= max_rate_1e18` (`Error::RateOutOfBounds (5)`).
   - `batch.timestamp >= newest.timestamp` (`Error::StaleTimestamp (6)`; duplicate timestamp is idempotently skipped).
   - Pushes `(rate_1e18, timestamp)` into a 5-sample ring buffer (`MAX_RING_SAMPLES = 5`).
2. **SEP-40 `lastprice` / `prices` (8 decimals):** Composes each stored share rate with the configured Stellar `BaseUsdOracle` (RedStone `USDC/USD` on Mainnet, scaled to 8 decimals):
   ```text
   price_usd_8 = floor(rate_1e18 * usdc_price_8 / 1e18)
   timestamp   = min(sample.timestamp, usdc_ts)
   ```
   Using `min(sample.timestamp, usdc_ts)` guarantees that staleness in **either** the cross-chain rate push or the Stellar USDC/USD feed is immediately visible to `ElasticVault`.

---

## 4. Live Testnet Deployment & Verified Cross-Chain Flow

Testnet runs on the active LayerZero V2 pathway **Arbitrum Sepolia (`EID 40231`) <-> Stellar Testnet (`EID 40600`)**.

- **LayerZero V2 Stellar Testnet Infrastructure:**
  - `EndpointV2`: `CALTBA5S6GRJEHAXFP45LGGLKWWAF7HTZCPNUBUJF2HWWRRLQNV35AIV`
  - `Send/Receive ULN302`: `CCMLPCAWCPIIMXOHJJKU3NZLOFTT2O6QTB2UUFPN6SEHLK35QRHVKKMB`
  - Active Testnet DVN: `CB7EWGPRGD3R3CD2DIYIVXMOEFDINVBGBFFQLFMEMXFWJFJIMHA7ZLSA`
- **Verified End-to-End Yield Settlement (`deployments/omnichain-tranched-testnet.json`):**
  1. Bumped all 3 mock ERC-4626 vaults by `+1%` on Arbitrum Sepolia and called `BaseRatePusher::pushRates` (`0x6a2f6905...519f5`).
  2. Verified LayerZero V2 delivery into `CrossChainRateOracle` on Stellar Testnet (`2b38f65e...4a85`).
  3. Called `ElasticVault::sync_rebase()` (`7c99b22c...3c37`): `1 hYIELD` rose from `$1.0000000` to `$1.0079999` (`+0.80%`, matching `80%` EVM weight * `+1%` with `20%` `deJAAA` flat).
  4. Called `TrancheVault::sync_epoch()` (`94bcf327...555a8`): `syUSD` rose from `$50.0000000` to `$50.2999962` (`+0.60%` = exact `75%` senior share) and `xYIELD` rose from `$1.0000000` to `$1.0139998` (`+1.40%` = `1.75x` leveraged organic gain).
  5. Rebalanced and seeded all three Stellar SushiV3 pools (`hSUSDAI`, `hSUSDE`, `hSYRUPUSDC`) to **$5,000,000 per side** (`$10M TVL` each) bridged over LayerZero V2 from Arbitrum Sepolia.

---

## 5. Mainnet Migration Path

Moving Omnichain Yield from Testnet to Stellar Mainnet (`EID 30600`) requires zero changes to `ElasticVault`, `WeUsd`, `TrancheVault`, `XBasketToken`, `BasketZapper`, `CrossChainOft`, or `CrossChainRateOracle`:

1. **Source chains:** Point `YieldOFTAdapter` / `YieldOFTAdapter6` and `BaseRatePusher` at live Mainnet ERC-4626 contracts (`sUSDai` on Arbitrum `EID 30110`; `sUSDe` and `syrupUSDC` on Ethereum `EID 30101`).
2. **Base USD feed & native leg:** Configure `CrossChainRateOracle`'s `base_oracle` to Stellar Mainnet RedStone `USDC/USD`, and wire the 20% `deJAAA` leg directly to Stellar Mainnet Centrifuge `deJAAA` + RedStone `deJAAA/USD`.
3. **LayerZero security:** Configure a multi-DVN ULN quorum (e.g., 2-of-3 independent DVNs with non-zero block confirmations) and transfer OApp `owner` and `delegate` roles to a multisig.
4. **Keeper automation:** Run a lightweight periodic keeper calling permissionless `BaseRatePusher::pushRates` (e.g., every 4–6 hours or on `>= 5 bps` rate drift) followed by `sync_rebase()` on Stellar.
5. **DEX liquidity:** Point `BasketZapper` routes at Mainnet SushiSwap V3 / Aquarius pools seeded by market makers who arbitrage bridged OFT prices against EVM redemption value.
