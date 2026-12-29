# [Velorum](https://velorum.0ai.run)

A Next.js App Router client for the Stellar Testnet deployment of Elastic’s eUSD, weUSD, sUSD and xBASKET. The app streams its opening view while it reads the public reserve. You can inspect the basket, run local scenarios and preview quotes without connecting a wallet.

The All-Weather basket starts at **55% deJAAA, 25% deJTRSY, 12% CETES and 8% XAUM**. The Testnet faucet issues mock tokens. The oracle uses a dated RedStone USD snapshot and public Testnet adjustments. Wallet operations run on Stellar Testnet. The starting weights drift with prices.

If you used the original vault, open [the legacy portfolio](https://velorum.0ai.run/legacy#portfolio) from Portfolio. Both deployments share your wallet connection. Their balances, claims, activity and Risk split rules stay separate. No tokens are exchanged when you switch.

## Run locally

Use Node.js 22.19 or later and pnpm 10. From this directory, run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). If the host blocks native filesystem watchers, use `WATCHPACK_POLLING=1200 pnpm dev --webpack` on macOS or Linux.

For production, run `pnpm build` followed by `pnpm start`. Both the server and browser need access to [Stellar Testnet RPC](https://soroban-testnet.stellar.org). No API key or server signing key is needed.

## Deploy to Cloudflare

The `velorum` Worker serves [velorum.0ai.run](https://velorum.0ai.run) with [OpenNext](open-next.config.ts). [Wrangler](wrangler.jsonc) binds only this hostname. The [Worker](worker.mjs) redirects HTTP page requests to HTTPS on that domain. Local preview stays on localhost. The server reads public Stellar Testnet state on each page request. The browser handles wallet access and signing.

From `frontend/`, install with the frozen lockfile as above. Use `pnpm preview` to build and run the Worker locally. To publish with a Cloudflare account that manages `0ai.run`, run

```sh
pnpm exec wrangler whoami
pnpm run deploy
APP_URL=https://velorum.0ai.run pnpm test:ui
```

The browser check uses Chromium and makes read-only Testnet calls. Pushing to GitHub and publishing the Worker are separate steps.

## Start with Portfolio

Open [Portfolio](https://velorum.0ai.run/#portfolio) and choose **How the tokens connect**. Each step is optional. Holding eUSD and wrapping it into weUSD give you exposure to the same basket. The eUSD amount changes when the vault reprices. With weUSD the number of tokens stays the same and their price changes.

1. Select **Connect wallet**. Choose **Browser wallet** for a Testnet account funded by Friendbot, or [Varial (formerly Freighter)](https://stellar.org/blog/foundation-news/freighter-is-now-varial) for the browser extension. In Varial, open **Settings → Network** and set **Current Network** to **Test Net**. If your account is new, check its public address and select **Get XLM and connect**. Open Varial once to refresh its XLM balance before signing.
2. Select **Get starter basket** to receive 1 to 1,000 packs. Review all four test tokens before confirming. Once you hold the basket, **Preview a mint** shows which balance limits the mint, how much collateral stays in your wallet and what the new eUSD balance would be. Use **See exact deposits** for token amounts.
3. **Preview wrapping** starts with just the eUSD from the latest mint. When a rounded amount would change the number of shares, Velorum uses the exact shares. Check the amount before confirming.
4. Select a position to see its value and next steps. The portfolio total adds the positions, unused basket tokens and unclaimed collateral. It counts weUSD once, at its eUSD value. All dollar amounts use Testnet valuations.

You can also start with **Get starter basket** in the Vault before connecting. Connecting opens the four-token review. You can cancel there without requesting the tokens.

## Choose a position in Risk split

Open [Risk split](https://velorum.0ai.run/#risk), third in the main navigation, with or without a wallet. One pool holds weUSD. Choose the sUSD or xBASKET token in the diagram to open its order form. **Redeem** exchanges a position back to weUSD when the contract allows it.

- **weUSD** follows the basket.
- **sUSD** has the first claim on the pool. At settlement, a new high in weUSD can earn 65% of the return above the previous high on the sUSD claim. The pool caps that payout to preserve 115% coverage. It starts losing value once xBASKET runs out. The entire balance can be lost.
- **xBASKET** absorbs losses first and gets the gains left after sUSD settlement. Its price changes while your token count stays fixed. It can lose its entire value. Redemption can pause while the position still has value.

**Compare $10 in each** opens a local estimate at unchanged prices. Try a 10% rise or drop, or use **Custom change**. **When would sUSD lose value?** uses the actual pool balance to find the first whole percentage drop that would exhaust xBASKET and affect sUSD. **How gains are shared** explains how a new high and the 115% backing requirement affect settlement.

If you need weUSD, the form guides you through the missing steps. Once you have a deposit quote, **Try a price change with my deposit** uses the larger pool and your quoted shares. This can give a different result from an existing $10 holding. Neither example submits a trade. **Pool details** shows the current pool and previews the next settlement when prices are live. While prices are on hold, deposits and xBASKET withdrawals pause. An eligible sUSD withdrawal uses the last accepted prices.

Before signing, check the exact minimum return, destination and network. If the latest simulation returns a different position quote, the app asks for another review. If a trade would leave less than 115% backing, a smaller amount is suggested only after the contract quotes it.

To exit, select a position in Portfolio. Redeeming sUSD shares or xBASKET returns weUSD. You can stop there, unwrap that amount to eUSD or continue to the four basket tokens. Each step needs its own approval. Continuing from a receipt carries over the exact returned shares.

## Vault

1. In **Vault → Mint**, enter an eUSD target or select **Shares** to specify exact shares. The inline switch converts the amount at the current vault rate. Switch back without editing to recover your original digits while the rate and balance are unchanged. Choose **50%** or **Max** to fill half or all of the available amount. The quick estimate uses current pool quantities. Only the contract quote opens for review. Each quoted deposit sets a maximum. Rounding deposits up can change the nominal result slightly.
2. Under **Redeem**, select **eUSD**, **Shares** or **Full balance**. Each quoted amount is the minimum return for that asset. If delivery fails for a token, the receipt marks it **Set aside to claim**. Choose **View claims** or open **Portfolio**. Check the **My wallet** address or select **Change address** for a different recipient. Each token needs a separate claim.
3. Under **Wrap**, choose eUSD or shares. Choose **Switch to unwrap** to turn weUSD back into eUSD. Switching transaction tabs preserves drafts in this view. Disconnecting clears them.

Amounts are rounded for display. **Show exact amounts** reveals the raw precision in a basket breakdown, a review or a receipt. Focusing the amount field also shows the full input. **Max**, quotes, deposits, minimum returns and the next step from a receipt keep the full units.

**Before signing**, check the wallet, network, quantities and any recipient or trade limits. Enter opens a valid trade for review. Escape returns to the form. Once submitted, use **Minimize** to browse while confirmation is pending. **Activity** reopens the receipt and links to Stellar Expert. If you reload during a submission, reconnect the same wallet in the same browser to resume the receipt check. **Check again** looks up the existing hash. Verify the result before considering a new transaction. Canceling a signature sends nothing and leaves Activity unchanged.

**Test tokens only.** The browser wallet stores an unencrypted secret in this browser’s local storage for this origin. Disconnecting keeps the key for reuse. Clearing site data deletes it. Anyone with browser access can use the key. Never send real funds or reuse the key elsewhere.

## Simulator

Open [Local preview](https://velorum.0ai.run/#simulator) without a wallet. The opening example shows what a 3% decrease in deJAAA would do to $100 in the current basket. You can also test rising Treasury bill prices, a weaker peso or a rise in gold. Each scenario changes the selected token’s USD price.

- Select the example amount to edit it. Pick a scenario or the whole basket, or select a colored segment or token name to move just that asset. Move the slider to change prices by up to 50% either way. **Reset** returns the price change to zero.
- **Compare four tokens** starts each position at the same value. eUSD changes in quantity and weUSD changes in price. The risk pool assigns losses to xBASKET first. **See all prices** shows reserve value, new basket weights and exact prices.
- **Use my wallet** values the positions, unused tokens and outstanding claims that also appear in Portfolio. Expand **Basket tokens** and **Claims** to see each quantity and its change in value. These estimates start from the vault’s accepted prices, assume the hypothetical prices are accepted and show the risk pool before settlement. They require no signature. A partial or inconsistent wallet read suppresses the total.

[Shared Testnet](https://velorum.0ai.run/#simulator/shared) compares the last accepted prices with the latest oracle quotes. Open **How prices are checked** to see each source and observation time. The vault checks the age and bounds of readings and can keep a stale asset’s previous price or freeze an update. **Review sync** shows the vault’s simulated outcome. When the vault emits a matching rebase event, the preview also shows its reserve estimate, the value of one weUSD and the change to any eUSD you hold.

**Edit shared prices** is optional. It changes the oracle for everyone on this deployment. Each adjustment affects one selected asset. A 1% change is 100 basis points. Repeated changes compound. Reset clears the simulated changes for everyone. Changing prices, resetting the feed and syncing the vault each need separate review and approval. Your local scenario never becomes a shared transaction. The app checks the sync outcome and any quoted reserve values again before signing. Prices can still change before execution.

### Recovering from a price hold

Select **Check sync** in Risk split or **Check price sync** on a paused order. [Shared Testnet](https://velorum.0ai.run/#simulator/shared) asks the vault what a sync would do. You can check without connecting a wallet.

- **Still on hold** means a sync would keep the previous prices. The vault compares each price with its last accepted value. The initial deviation limits are 3% for deJAAA, 2% for deJTRSY, 5% for CETES and 10% for XAUM. The editor estimates the combined move using the latest quotes and the deployed contract’s limits.
- **Stale prices remain** means at least one feed still needs a fresh reading. Select **Check again** to refresh the preview.
- **Ready to sync** means a wallet can use **Review sync** and **Confirm price sync** to submit the update. Check for **Applied** on the receipt, then return to Risk split. The pool also checks its own backing for each trade.

A persistent move needs another sync after at least 15 minutes. New readings for materially moved prices must be independent, all prices must stay within bounds and they must agree with the pending snapshot within 2%. A return to the normal range can clear the hold sooner. A different large move can start a new waiting period. Refreshing or waiting by itself never submits a transaction. The vault can return **Tripped** even on a confirmed transaction.

## Implementation

- [lib/testnet.json](lib/testnet.json) contains the public client configuration from the [All-Weather manifest](../deployments/all-weather-testnet.json). Run `node scripts/deploy-all-weather.mjs --config` to print the verified configuration. [lib/legacy-testnet.json](lib/legacy-testnet.json) retains the [original addresses](../deployments/testnet.json). Offline tests check both manifests.
- [lib/read.ts](lib/read.ts) uses Soroban simulations for the vault, token, faucet and oracle views. Public data refreshes every 30 seconds while visible, when returning to the tab and after transactions. The ledger button refreshes on demand. Absent data is never replaced with initialization values.
- [lib/units.ts](lib/units.ts) keeps contract arithmetic in integers. eUSD and accepted USD prices use 7 decimals. deJAAA and deJTRSY use 18, CETES uses 7 and XAUM uses 9. Each token’s value rounds down to vault precision before summing. Shares and weUSD use 13. Raw stress-oracle prices use 14. A whole weUSD locks one share.
- [lib/simulation.ts](lib/simulation.ts) applies each price move once to the selected assets, reprices the reserve with unchanged quantities, then values the example, wallet or four equal positions. The shared sync estimate comes from the vault contract through [lib/read.ts](lib/read.ts).
- [lib/risk.ts](lib/risk.ts) calculates equal-stake comparisons, settlement, coverage gates and the effect of a proposed deposit. Only the on-chain quote can set an order's minimum.
- [lib/transactions.ts](lib/transactions.ts) encodes the address, i128, u32 and vector arguments, simulates, assembles, obtains a local or Varial signature, submits once and checks the hash. Receipts use the contract result and matching execution events to distinguish the amount credited, shares issued and delivery claims. Activity stores up to 30 receipts per account on this browser. Check an unresolved receipt before retrying.
- The simulator compares the vault’s accepted prices with the Testnet oracle. Each asset has a separate USD feed keyed by its Testnet address. CETES already includes peso exposure. The snapshot timestamp and per-asset observations are recorded in the manifest. Reset restores these starting prices. The vault applies them only after a successful sync.

### Reproducing the Testnet setup

The app already has a deployment. Publishing a frontend requires no contract operations. To inspect the public reference with read-only simulations, run `node scripts/deploy-all-weather.mjs` from this directory. That command verifies the Mainnet token symbols and decimals and calculates the smallest quantities for a $100 starter pack using the new observations.

For a **fresh, separate Testnet deployment**, build with `make build-wasm-root` from the repository root, then use the following in a checkout with no existing All-Weather manifest. These operations require a funded Testnet CLI identity, seed both contracts permanently with test tokens and enable public demo adjustments. The script defaults to `elastic-deployer` and refuses to replace the recorded deployment. Check the pending file before using `--resume` after an interrupted vault creation.

```sh
node frontend/scripts/deploy-all-weather.mjs --deploy
STELLAR_MANIFEST="$PWD/deployments/all-weather-testnet.json" bash scripts/deploy-v2-testnet.sh
node frontend/scripts/deploy-all-weather.mjs --config
```

Compare the printed configuration with the recorded deployment before updating the client. Preserve the old manifest and a way for existing wallets to access their balances.

## Checks

```sh
pnpm check
pnpm test
pnpm test:freighter
pnpm test:live
pnpm build
```

The `test:freighter` checks use a local stand-in for Varial’s Freighter API. They cover Testnet selection, funding consent, a lost Friendbot response, account changes, declined requests and the signed transaction returned to the app. See [the verification log](VERIFICATION.md) for the separate run with the official extension. The live test uses a fresh unfunded address for public reads and simulations. It never signs or broadcasts. The browser checks below use a running frontend. Set `APP_URL` to its origin if you use a different port.

```sh
pnpm exec playwright install chromium webkit firefox
export APP_URL=http://127.0.0.1:3000
pnpm test:ui
pnpm test:ui webkit
pnpm test:ui firefox
pnpm test:legacy
pnpm test:recovery
pnpm test:states
pnpm test:states webkit
pnpm test:states firefox
```

The legacy test uses an unfunded browser wallet and synthetic receipt history to check navigation and both live vaults. The UI suite checks keyboard interaction, layouts, reduced motion, accessibility and read-only calls. Recovery tests interrupt selected reads in Chromium and check stale quotes, retries, unavailable data, a missing extension and blocked browser storage. The states test uses a disposable unfunded browser profile and synthetic read results to exercise claims, stale reviews, circuit breakers, guided entry, mobile positions and paused exits. It blocks submissions.

**Optional signed Testnet run**. The following command creates one isolated browser wallet on localhost, funds it through Friendbot and submits 12 transactions using test tokens. It drops the successful faucet response at the browser boundary to check recovery by hash. It checks for duplicate submissions, validates transaction envelopes and receipts, then verifies the final balances. It opens shared actions for review without submitting them.

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip
```

Two shorter phone checks exercise connection, repeat mints and recovery.

- `starter` opens the Vault basket review from a disconnected page, cancels it, gets two packs from Portfolio and mints twice. It wraps only the second mint, checks the first holding is untouched, unwraps and redeems everything in six transactions.
- `reload` submits one basket request, reloads while confirmation reads are blocked, and verifies **Check again** retrieves the same hash. The wallet keeps the basket tokens.

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip starter
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip reload
```

For the seven-step phone journey, use the same opt-in with a fresh wallet. This run starts at Risk split, gets the starter tokens, mints and wraps eUSD, enters xBASKET, then follows the receipts back to all four basket tokens. It checks that the selected position survives each step, that the next form carries forward the exact confirmed return and that all four balances are zero at the end. When only weUSD remains, it checks the Portfolio unwrap amount against the redemption receipt.

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip guided
```

To exercise shared settlement too, the following mode signs **two additional Testnet transactions** before the phone journey. It requires an **Applied** preview, submits the price sync, checks the resulting reserve and settles the tranche epoch for all holders. It also checks that trying a local price change keeps the exact deposit amount. It sends no oracle edits or reset.

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip sync
```

The `prices` mode is for a new, unpublished vault only. It requires a second opt-in through `TESTNET_PRICE_EDITS` with the new oracle address. It signs four shared price edits, checks the prospective vault value after each and resets the feed if no other changes occurred. It does not sync adjusted prices.

All signed runs use temporary browser profiles. If navigation fails after a verified transaction, the test tries to redeem the remaining demo positions through the UI before closing. An unverified submission stops further transactions. A crash or failed exit can leave test positions in the pool after the browser closes.

Set `SCREENSHOTS` to a directory to save the browser run’s review and result screens. [Verification](VERIFICATION.md) links to recorded Testnet receipts.

## Visual assets

The app serves the [Orbital token marks](public/tokens/velorum/) as local SVGs. eUSD and weUSD share a tilted lowercase e, with a broken orbit around the wrapped token. sUSD uses a split S and xBASKET uses four segments that form an X. [marks.jsx](velorum/marks.jsx) maps legacy symbols to the same artwork.

The external token designs use the references below. CETES features an agave motif in place of the original portrait.

| Token | Design reference |
| --- | --- |
| deJAAA and deJTRSY | [Centrifuge’s Stellar metadata](https://centrifuge.io/.well-known/stellar.toml) lists the [deJAAA](https://centrifuge.mypinata.cloud/ipfs/bafkreifp5ww5lpbgrny36oxgzg2kjw2226lmj2vmekp4nqemm5ewhhtmwi) and [deJTRSY](https://centrifuge.mypinata.cloud/ipfs/bafkreieracb5e57bhg7bphd7sp4hxf3yhbm3cxinst3o5mennfosagkxuu) SVG wordmarks. |
| CETES | [Etherfuse’s CETES portrait](https://static.etherfuse.com/stablebond/spl-cetes.png) |
| XAUM | [Matrixdock Gold](https://www.matrixdock.com/xaum) emblem from [Jupiter’s token directory](https://static.datapi.jup.ag/token-icons/dfc6861829ff401a24ad003bae7b529346629af2bb90687d6c563937e1b657ea.webp) |
| USDC and EURC | [Circle’s Stellar metadata](https://circle.com/.well-known/stellar.toml) lists the [USDC](https://www.circle.com/usdc-icon) and [EURC](https://www.circle.com/eurc-icon) logos. |
| AAPL and NVDA | [Apple](public/apple.svg) and [NVIDIA](public/nvidia.svg) marks used in the legacy basket |

[Velorum](velorum/) adapts the [standalone study](../prototypes/velorum/README.md) and its Aceternity UI effects. Newsreader and Instrument Sans ship with their licenses in [art](velorum/art/). The offline study remains separate from the Next.js app. Its model, example accounts and generated receipts are excluded from the live client.
