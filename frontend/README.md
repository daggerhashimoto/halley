# Velorum web app

Runs on Stellar Testnet, live at [velorum.0ai.run](https://velorum.0ai.run) and [halley.finance](https://halley.finance).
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
(formerly Freighter) set to Test Net, then choose **Get starter basket**. The browser wallet keeps
its key unencrypted in the browser and is for test tokens only.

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
pnpm test:states     # claims, price holds, stale quotes; add webkit or firefox
pnpm test:recovery   # failed reads and blocked storage
```

None of these sign anything. This one does, with throwaway wallets and test tokens:

```sh
TESTNET_ROUNDTRIP=1 pnpm test:roundtrip [starter|reload|guided|sync]
```

`sync` also updates prices and settles the pool for everyone. A fifth mode, `prices`, edits the
shared oracle. Use it only on a new, unpublished vault.

[These 85 Testnet transactions](verification/all-weather-testnet.csv) were signed by the browser
tests against the current deployment.

## Deploy

Use the Cloudflare account that manages both `0ai.run` and `halley.finance`.
Both domains use the same Worker. `www.halley.finance` redirects to `halley.finance`.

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

- `lib/testnet.json`: contract addresses, generated from the [manifest](../deployments/all-weather-testnet.json)
- `lib/read.ts`: contract reads, refreshed every 30 seconds
- `lib/zapper.ts`: USDC zap quotes and limits
- `lib/transactions.ts`: simulate, sign, submit once, then check the result by hash
- `lib/units.ts`: integer arithmetic that matches the contracts
- `lib/simulation.ts`, `lib/risk.ts`: local estimates; order minimums always come from a contract quote

Decimals: 7 for eUSD and accepted prices, 13 for shares and weUSD, 14 for raw oracle prices.

## When prices are on hold

If a sync finds a move above the limits, eUSD keeps the old prices. sUSD and xBASKET deposits and
xBASKET redemptions pause. Minting and redeeming eUSD, and redeeming sUSD, still work.

To clear the hold, sync again once prices are back within the limits, or after at least 15 minutes
with fresh prices within 2% of the held ones. Nothing happens on a timer. The limits are 3% for
deJAAA, 2% for deJTRSY, 5% for CETES, 10% for XAUM and 15% for the whole basket.

## Token marks

The marks in `public/tokens/velorum/` are drawn for Velorum. deJAAA and deJTRSY follow
[Centrifuge](https://centrifuge.io/.well-known/stellar.toml), CETES
[Etherfuse](https://static.etherfuse.com/stablebond/spl-cetes.png), XAUM
[Matrixdock](https://www.matrixdock.com/xaum) and USDC [Circle](https://www.circle.com/usdc-icon).
