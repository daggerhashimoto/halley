# Working on Halley

Halley runs two reserve vaults on Stellar Testnet. Start with the [README](README.md)
for the product and deployment map. For changes under `frontend/`, also follow
[frontend/AGENTS.md](frontend/AGENTS.md).

## Where to work

| Task | Start here |
| --- | --- |
| App and navigation | `frontend/app/`, `frontend/components/`, `frontend/velorum/shell.jsx`. The separate design prototype lives in `prototypes/velorum/`. |
| Public docs at `/docs` | [Article registry](frontend/app/docs/articles/index.ts). Keep slugs and section IDs stable. The articles drive navigation, search and the sitemap. |
| Soroban accounting | `contracts/` and [protocol math](docs/protocol.md). Check [oracle rules](docs/oracles-and-safety.md) for price holds and [zapper budgets](docs/zapper-and-budgets.md) for USDC routes. |
| Cross-chain assets | `evm/src/`, `contracts/cross-chain-oft/`, `contracts/cross-chain-oracle/` and [bridge design](docs/omnichain.md). |
| Lean proofs and Rust replay | [Proof guide](proofs/README.md), `proofs/Elastic/` and `proofs/recorder/`. The theorems cover the accounting models. Compiled WASM, oracle accuracy and swaps are outside their scope. |

## Keep the two vaults distinct

Use [the vault registry](frontend/lib/vaults.ts) to resolve contract IDs, token labels,
asset decimals and oracle settings. Internal token roles use the All-Weather names in both vaults.

| Vault | Reserve | Wrapped | Senior | Junior |
| --- | --- | --- | --- | --- |
| All-Weather | eUSD | weUSD | sUSD | xBASKET |
| Omnichain Yield | hyUSD | hYIELD | syUSD | xYIELD |

- Scope quotes, claims and receipts to the selected vault. Count shared wallet USDC once
  when aggregating the portfolio. Test switching vaults with an order in progress.
- Match contract rounding with integer math in [units.ts](frontend/lib/units.ts).
  Reserve and senior balances use 7 decimals. Internal shares, wrapped and junior tokens use 13.
- Derive order limits from contract quotes. APYs and simulator outputs are estimates.
  Follow [transactions.ts](frontend/lib/transactions.ts) to simulate before signing, submit
  once and look up the result by hash if the response is lost.
- When changing addresses, reconcile `frontend/lib/testnet.json` with
  [All-Weather](deployments/all-weather-testnet.json) and `frontend/lib/omnichain-yield.json`
  with [Omnichain Yield](deployments/omnichain-tranched-testnet.json).

## Verify the affected area

| Working directory | Checks |
| --- | --- |
| Repository root | `make check` runs format, Clippy, WASM builds and Rust tests. Use `make test` for tests with their required WASM, and `make bench-budget` for resource changes. |
| `evm/` | Run `pnpm install --frozen-lockfile`, ensure `lib/forge-std/` is present, then run `forge test`. |
| `proofs/` | Run `./check.sh`. To refresh recorded contract calls, run `recorder/record.sh` before checking. |
| `frontend/` | Use Node 22.19+ and pnpm 10. Run `pnpm install --frozen-lockfile`, then `pnpm check` and `pnpm test`. Use `pnpm test:freighter` for the wallet adapter. |

For browser checks, [install Playwright browsers](frontend/README.md#test) once.
Run `pnpm dev` in `frontend/`. In a second terminal in that directory, run `pnpm test:ui`
for the app or `pnpm test:docs` for the docs. Both default to `http://127.0.0.1:3000` and
accept `APP_URL`. For shared UI changes, check both vaults, mobile and desktop layouts,
light and dark themes, and keyboard navigation.

After committing proof changes, run `pnpm check:proofs` in `frontend/` to pin the source
revision. Include the updated `frontend/verification/proofs.json` in the follow-up commit.
The dev and build scripts generate `frontend/public/lean-proofs.json`.

## Testnet and releases

- `pnpm test:live` reads Testnet. Use `pnpm test:states` and `pnpm test:recovery` against
  a local app for wallet scenarios without signing.
- `pnpm test:roundtrip` requires `TESTNET_ROUNDTRIP=1` and signs transactions. Its `sync`
  mode updates shared state. Reserve `prices` for a new, unpublished vault. Run ledger writes
  only within the requested scope. Keep private keys and seeds out of Git and logs.
- A Git push and a Cloudflare release are separate operations. The app and docs share the
  `velorum` Worker. For a requested release, follow the [deployment steps](frontend/README.md#deploy)
  and verify both production domains.
