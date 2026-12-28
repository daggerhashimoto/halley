# Elastic Testnet verification

On December 28, 2026, two disposable demo wallets were generated in separate browser origins and funded through Friendbot. Testnet RPC returned `SUCCESS` for the 12 signed transactions below. Each ledger number opens the transaction in Stellar Expert. Testnet history and deployments may reset.

| Ledger | Contract method | Result |
| --- | --- | --- |
| [6491039](https://stellar.expert/explorer/testnet/tx/01655f91db940dfb85d7d627fc9feeb15e9650ab48bdb2147662069621f1e274) | `mint_basket_pack` | One five-token starter pack |
| [6491049](https://stellar.expert/explorer/testnet/tx/073917f1380246e8b8911b0aeaf1df0b203ac7de1f16dd36b1b2c17a96b52a1f) | `mint_shares` | Target of 5 eUSD, signed for 4.999999097361 shares |
| [6491057](https://stellar.expert/explorer/testnet/tx/5a684b329cffb3cb3629cac16990ffbc71d2d845779db161c2d32d25c0fa8a86) | `wrap_amount` | 1 eUSD locked for 0.9999997658056 weUSD |
| [6491071](https://stellar.expert/explorer/testnet/tx/036f63c6feaf98e3ff4739fc6d5ac1c2c8457ded2bd644cbd6184dfcbe64e99d) | `wrap_shares` | 0.5 shares locked for 0.5 weUSD |
| [6491076](https://stellar.expert/explorer/testnet/tx/53cf6fe856345d9bc5c3c7c05231c07903e94cef89208673bccd2f7d818db6c7) | `unwrap` | 0.5 weUSD unwrapped |
| [6491085](https://stellar.expert/explorer/testnet/tx/6e98166b70252959f3c3caa47cef3e329afcae04d1f29d45b081c0088b5650cf) | `redeem_amount` | 0.75 eUSD redeemed |
| [6491094](https://stellar.expert/explorer/testnet/tx/f4cf499393812a799f70771dfde1fcf47c823e39abcf55c4de33f5e43ca52eaf) | `redeem_shares` | 0.25 shares redeemed |
| [6491138](https://stellar.expert/explorer/testnet/tx/5ca553f8c0b1776cbfcfb4a119cda43881a12baa1fd299fa45895dba45e6129e) | `transfer` | All 0.9999997658056 weUSD sent to the second wallet |
| [6491146](https://stellar.expert/explorer/testnet/tx/6f4c04daa0838d66d361c6ebb7bd25941cdc7f683ef801f177712e4d108fd8f6) | `transfer` | All 3.0000005 eUSD sent to the second wallet |
| [6491154](https://stellar.expert/explorer/testnet/tx/4177c72cb13d8af915083a7d7685d3d26f2e4652b32e590ccc7766f8271c86da) | `unwrap` | Second wallet unwrapped all its weUSD |
| [6491161](https://stellar.expert/explorer/testnet/tx/1895ecf9861bc26c3dfa30236615f9c33d32255d35efabc2b33860f96eeada1d) | `redeem_all` | Second wallet redeemed all remaining shares |
| [6491169](https://stellar.expert/explorer/testnet/tx/3001b8ecb66fd63a85f8eb84a3cd08d8109260711dbf1ea0d85a65c6597fa712) | `sync_rebase` | Vault returned `Applied` |

The confirmed mint and three redemptions returned five amounts matching the exact limits supplied with each call. After both transfers, wallet one held zero eUSD, zero internal shares and zero weUSD. After the full redemption, both wallets had zero eUSD, shares, weUSD and reserved claims. The vault’s total shares and locked seed were both 199.9691548 at ledger 6491162. The last sync returned 0, which the UI displayed as **Applied**.

## Scope of the checks

- `pnpm test:live` read the deployed metadata, public state, prices, balances, claims and both previews. It compared exact per-leg integer rounding against the live pool and share supply.
- The three market shocks and reset were simulated against the deployed StressOracle. No shock was broadcast to the shared oracle. A simulated claim from an account without a claim returned the expected vault error 26. No positive claim was available to withdraw.
- Synthetic component checks separately exercised pending and partial snapshots, paused minting, selective claim visibility and a confirmed tripped breaker. These are local UI checks.
- The production homepage rendered live state at ledger 6491352 with no wallet connected. The browser showed three live feeds, two fallback feeds and one simulated input. A 3.5 eUSD target returned a five-token quote. The console showed zero errors and zero warnings.
- Browser checks used Playwright CLI with [Moli](https://github.com/lexmount/moli) over CDP. Checks covered 320–1440 pixel layouts, wallet restoration and disconnect, transaction receipts, invalid amounts, the market simulator and the missing-extension message. No Freighter extension was available for a real signature. The installed Freighter SDK emits its deprecation warning when that option loads.
