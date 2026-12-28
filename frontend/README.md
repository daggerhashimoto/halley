# Elastic

A Next.js App Router client for the Stellar Testnet deployment of eUSD and weUSD. The first response includes the current public reserve, even without a wallet.

## Run locally

Use Node.js 22.12 or later and pnpm 10. From this directory, run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). If the host blocks native filesystem watchers, use `WATCHPACK_POLLING=1200 pnpm dev --webpack` on macOS or Linux.

For production, run `pnpm build` followed by `pnpm start`. Both the server and browser need access to [Stellar Testnet RPC](https://soroban-testnet.stellar.org). No API key or server signing key is needed.

## Try the vault

1. Select **Connect wallet**. Choose **Testnet demo wallet** for a browser-generated account funded through Friendbot, or use a funded Freighter account set to Stellar Testnet.
2. Select **Get starter basket**. Portfolio also lets you request multiple packs. The five quantities come from the faucet contract.
3. Enter an eUSD target on **Mint** or select **Shares** to specify exact shares. Review the live collateral quote. The app sends the five quoted amounts as the maximum deposits. Rounding each deposit up can change the nominal result slightly.
4. Under **Redeem**, select **eUSD**, **Shares** or **Full balance**. Each quoted amount is the minimum return for that asset. Portfolio shows any reserved claims and lets you deliver them to your wallet or another Stellar address.
5. Under **Wrap**, select eUSD or shares. Use the center arrow to unwrap weUSD. The wrapper takes a single signature. **Send** supports either token and requires a recipient review. **Max** uses the exact balance.
6. In **Simulator**, choose a shock or reset the oracle, then select **Sync rebase**. These actions affect the shared Testnet deployment. A crash takes a positive magnitude, so 2,500 bps means a 25% fall. The sync preview runs in simulation. The confirmed receipt shows the contract’s actual outcome. A tripped breaker preserves accepted prices and saves a pending snapshot.

**Test tokens only.** The demo wallet stores an unencrypted secret in this browser’s local storage for this origin. Disconnecting keeps the key for reuse. Clearing site data deletes it. Anyone with browser access can use the key. Never send real funds or reuse the key elsewhere.

## Implementation

- [lib/testnet.json](lib/testnet.json) bundles only `networkPassphrase`, `rpcUrl` and `contracts` from the repository’s gitignored `../deployments/testnet.json`. Copy those fields again after a redeployment. The offline test checks them when the manifest is available.
- [lib/read.ts](lib/read.ts) uses Soroban simulations for the vault, token, faucet and oracle views. Public data refreshes every 30 seconds while visible, when returning to the tab and after transactions. The ledger button refreshes on demand. Absent data is never replaced with initialization values.
- [lib/units.ts](lib/units.ts) keeps contract arithmetic in integers. eUSD, USD prices and the five collateral tokens use 7 decimals. Shares and weUSD use 13. Raw stress-oracle prices use 14. A whole weUSD locks one share.
- [lib/transactions.ts](lib/transactions.ts) encodes the address, i128, u32 and vector arguments, simulates, assembles, obtains a local or Freighter signature, submits once and checks the hash. Activity stores up to 30 receipts per account on this browser. Check an unresolved receipt before retrying.
- The reserve uses accepted observations. The simulator compares those with current readings. Six inputs support five assets because tCETES combines a simulated local price and MXN/USD. Source labels come from `is_live`. Equity inputs use Pyth indices 3191 and 3188 when available.

## Checks

```sh
pnpm check
pnpm test
pnpm test:live
pnpm build
```

The live test only simulates transactions. It uses a fresh, unfunded address and does not sign or broadcast. [Verification](VERIFICATION.md) lists the separately submitted browser transactions and their Testnet receipts.

## Visual assets

The reserve uses an original alpine engraving. [Geist](https://github.com/google/fonts/tree/main/ofl/geist) is self-hosted under its [OFL license](app/assets/OFL.txt). The Apple and NVIDIA glyphs come from [Simple Icons](https://github.com/simple-icons/simple-icons).
