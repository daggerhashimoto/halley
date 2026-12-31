# Halley web app

Runs on Stellar Testnet, live at [halley.finance](https://halley.finance).
Next.js, deployed as a Cloudflare Worker.

## Run

Needs Node.js 22.19 or later and pnpm 10. No API keys.

```sh
pnpm install --frozen-lockfile
pnpm dev                  # localhost:3000
pnpm build && pnpm start  # production build
```

If file watching fails, use `WATCHPACK_POLLING=1200 pnpm dev --webpack`.

To use the app, connect the browser wallet or [Varial](https://stellar.org/blog/foundation-news/freighter-is-now-varial)
(formerly Freighter) set to Test Net. The browser wallet keeps its key unencrypted in the browser
and is for test tokens only.

Open [Tranches](http://localhost:3000/#tranches) to compare both vaults side by side. The top row
shows **sUSD** and **syUSD**. The bottom row shows **xBASKET** and **xYIELD**, which absorb losses
first in their respective vaults. Select an APY to see its assumptions, or use **Compare $10**
to try different basket moves. **Pool guide** opens the individual vault’s risk breakdown.

Choose a position to mint with USDC. If your wallet has none, choose **Request 1,000 USDC**.
Enter a budget to compare both positions and review a mint. Choose **Mint with weUSD** or
**Mint with hYIELD** to deposit the wrapped token directly. Connected wallets can redeem their
positions for USDC or the wrapped token from the same comparison.

Use the top vault switcher (or `?vault=omnichain-yield`) to switch between **All-Weather** and
**Omnichain Yield**. Omnichain Yield has no starter basket faucet; use USDC zaps to mint or redeem.

Open the **Proofs** menu to browse the proofs or choose **Simulator**. You can also
link directly to `/#simulator` for local previews or `/#simulator/shared` for Shared Testnet.

## Documentation site

Open [Halley Docs](http://localhost:3000/docs) locally. The app opens Docs in a new tab to keep
unfinished orders in place. The site shares the app’s theme and builds with the same Worker.
Its pages, search and worked examples need no wallet connection or live market data.

To add a topic, add an article to the relevant group in `app/docs/articles/`. Give its sections
stable IDs for shared links. The article list drives the sidebar, previous and next links,
static routes, search index and sitemap. Use `terms` for text inside generated tables and
`aliases` for exact searches such as token tickers.

## Token artwork

Each vault has four distinct marks in [public/tokens/velorum](public/tokens/velorum).
Each SVG filename matches the displayed ticker in [lib/vaults.ts](lib/vaults.ts), including case.
Pass the protocol role to `Coin` inside the appropriate `VaultProvider`. The UI resolves the
vault’s ticker for the image while orders and balances keep their original role identifiers.

| Vault | Base | Wrapped | Senior | Junior |
| --- | --- | --- | --- | --- |
| All-Weather | eUSD | weUSD | sUSD | xBASKET |
| Omnichain Yield | hyUSD | hYIELD | syUSD | xYIELD |

## Estimated APY

The [All-Weather estimates](verification/all-weather-apy.json) come from `opt4_gold` in the
[December 29 launch simulation](https://github.com/kimbotai1337/elastic/blob/b156af9e6e36c00617b7c80d7726e4120382ce20/docs/launch-basket-simulation.html).
The [comparison table](https://github.com/kimbotai1337/elastic/blob/b156af9e6e36c00617b7c80d7726e4120382ce20/docs/launch-basket-research.md#31-master-comparison-table-3000-fat-tail-paths--5y-history--live-slippage)
lists the four-token basket as Option 4. The report’s default three-token basket differs from this deployment.

The app shows one-year USD returns from 3,000 simulated paths, including asset price changes.
It uses the basket mean for both eUSD and weUSD, the sUSD mean and the xBASKET median.
The estimates assume 125% initial coverage. Live quotes, wallet performance and simulator
scenarios are independent of these fixed estimates. Testnet tokens have no real yield.

When updating the study, copy the matching candidate’s weights, settings and `mc` fields from
the report’s embedded `DATA` object and update the tests. The app hides the estimates if the
launch weights, senior share or coverage limits change.

## Proofs

Open `/#proofs` for questions about the vault, wrapping, Tranches and prices. `/#proofs/library`
lists every checked theorem by file. Both views work without a wallet. The proofs describe
handwritten accounting models. See [the proof notes](../proofs/README.md) for assumptions,
recorded contract comparisons and limits.

`pnpm dev` and `pnpm build` generate `public/lean-proofs.json` from the adjacent `proofs/`
directory and compare its inputs with [the verification report](verification/proofs.json).
These commands do not require Lean. The app loads the theorem text on demand, so anyone with
access to the deployed frontend can read it even when the GitHub repository is private.

After changing and committing the proof sources, run `pnpm check:proofs` from `frontend/`
with Lean installed. This runs [the checker](../proofs/check.sh), updates the report and pins
GitHub links to the latest commit that changed `proofs/`. Commit the updated report with any
changes to the [guide](lib/proof-guide.ts). Run `pnpm test` to check the links and source lines.

## Test

```sh
pnpm check           # types
pnpm test            # unit tests
pnpm test:freighter  # wallet adapter, against a stand-in
pnpm test:live       # read-only calls to Testnet
```

Browser tests need a running app at `APP_URL`, and `pnpm exec playwright install chromium webkit firefox` once:

```sh
pnpm test:ui         # layout, keyboard and accessibility; add webkit or firefox
pnpm test:docs       # documentation, links, search, illustrations and accessibility
pnpm test:states     # claims, price holds, stale quotes; add webkit or firefox
pnpm test:recovery   # failed reads and blocked storage
```

None of these sign anything. This one does, with throwaway wallets and test tokens:

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip [starter|reload|guided|risk|sync]
```

`risk` requests test USDC, mints sUSD and xBASKET with 10 USDC each, then redeems both back to USDC.
`sync` also updates prices and settles the pool for everyone. A separate mode, `prices`, edits the
shared oracle. Use it only on a new, unpublished vault.

[These 97 Testnet transactions](verification/all-weather-testnet.csv) were signed by the browser
tests against the current deployment. The `risk-1` run covers the USDC request, the sUSD mint and
redemption, then the xBASKET mint and redemption. The `guided-2` run follows a fresh mobile wallet
from a starter basket through eUSD and weUSD to xBASKET and back to the four basket tokens.

## Deploy

Use the Cloudflare account that manages both `0ai.run` and `halley.finance`.
The existing `velorum` Worker serves `halley.finance` and the legacy `velorum.0ai.run` address.
`www.halley.finance` redirects to `halley.finance`.

```sh
pnpm preview         # build and run the Worker locally
pnpm run deploy
APP_URL=https://velorum.0ai.run pnpm test:ui
APP_URL=https://halley.finance pnpm test:ui
```

Pushing to GitHub does not deploy.

To deploy a **new set of contracts** to Testnet, run this from the repository root, in a checkout
without an All-Weather manifest. It needs a funded Testnet CLI identity. The seed deposits stay in the
new contracts.

```sh
make build-wasm
node frontend/scripts/deploy-all-weather.mjs --deploy
bash scripts/deploy-tranches-testnet.sh
node frontend/scripts/deploy-all-weather.mjs --config   # save as frontend/lib/testnet.json
bash scripts/deploy-zapper-testnet.sh                   # adds zap to both files
```

If vault creation was interrupted, check the pending file and add `--resume`.

## Code

- `lib/vaults.ts`: vault registry (`all-weather` and `omnichain-yield`), token labels, and per-vault settings
- `lib/testnet.json`: All-Weather addresses, generated from [all-weather-testnet.json](../deployments/all-weather-testnet.json)
- `lib/omnichain-yield.json`: Omnichain Yield addresses, matching [omnichain-tranched-testnet.json](../deployments/omnichain-tranched-testnet.json)
- `lib/read.ts`: contract reads and mixed oracle normalization, refreshed every 30 seconds
- `lib/zapper.ts`: USDC zap quotes and limits
- `lib/transactions.ts`: simulate, sign, submit once, then check the result by hash
- `lib/units.ts`: integer arithmetic that matches the contracts
- `lib/simulation.ts`, `lib/risk.ts`: local estimates; order minimums always come from a contract quote

Decimals: 7 for reserve/senior tokens and accepted prices, 13 for shares and wrapped/junior tokens,
14 for StressOracle readings, and 8 for CrossChainRateOracle readings (normalized to 14 in `readMarket`).

## When prices are on hold

If a sync finds a move above the limits, eUSD keeps the old prices. sUSD and xBASKET deposits and
xBASKET redemptions pause. Minting and redeeming eUSD, and redeeming sUSD, still work.

To clear the hold, sync again once prices are back within the limits, or after at least 15 minutes
with fresh prices within 2% of the held ones. Nothing happens on a timer. The limits are 3% for
deJAAA, 2% for deJTRSY, 5% for CETES, 10% for XAUM and 15% for the whole basket.

## Halley logo

Use [the comet](public/halley.svg) for the standalone mark and [the horizontal logo](public/halley-horizontal.svg)
for the full name on dark backgrounds. The wordmark uses outlined Newsreader. The phone icon,
favicon and [link preview](public/halley-share.jpg) share the same gold and blue tails.

## Token marks

The marks in `public/tokens/velorum/` are drawn for Halley. deJAAA and deJTRSY follow
[Centrifuge](https://centrifuge.io/.well-known/stellar.toml), CETES
[Etherfuse](https://static.etherfuse.com/stablebond/spl-cetes.png), XAUM
[Matrixdock](https://www.matrixdock.com/xaum), USDC [Circle](https://www.circle.com/usdc-icon),
and `hSUSDAI`, `hSUSDE`, and `hSYRUPUSDC` mark the LayerZero-bridged Omnichain Yield legs.
