# Halley

Halley runs tranched reserve vaults on Stellar. Each vault holds a basket of tokenized assets and
issues four tokens from the same Soroban contracts.

Try both live vaults on Stellar Testnet at [halley.finance](https://halley.finance). Everything
uses test tokens and you can browse without a wallet.

![Halley Vaults homepage showing All-Weather and Omnichain Yield on Stellar Testnet](docs/homepage.png)

## Tokens

| Role | All-Weather | Omnichain Yield | What it does |
| --- | --- | --- | --- |
| Reserve | eUSD | hyUSD | Rebasing share of the basket, shown in dollars. Your balance moves with the basket's value rather than staying fixed at $1. |
| Wrapped | weUSD | hYIELD | Non-rebasing wrapper around the reserve. Your token count stays fixed and its price moves with the basket. |
| Senior | sUSD | syUSD | First claim on a wrapped-token pool. Earns a configured share of gains above the previous high (65% on All-Weather, 75% on Omnichain Yield), as far as 115% coverage allows. |
| Junior | xBASKET | xYIELD | Absorbs losses first, up to its full value, and keeps the remaining gains. Redeems while pool coverage stays above 115% and vault prices are live. |

`BasketZapper` swaps USDC through the basket's DEX pools and mints any of the four tokens in one
transaction, or redeems any of them back to USDC.

## Vaults

**All-Weather** starts at 55% deJAAA (AAA CLOs), 25% deJTRSY (US Treasury bills), 12% CETES
(Mexican Treasury bills), and 8% XAUM (gold). On Testnet, all four tokens are mocks and anyone can
edit the simulated oracle prices. On Mainnet, prices come from [RedStone](https://www.redstone.finance).

**Omnichain Yield** starts at 30% hSUSDAI (USD.AI sUSDai GPU credit, 8 decimals), 25% hSUSDE
(Ethena sUSDe perp funding, 8 decimals), 25% hSYRUPUSDC (Maple syrupUSDC institutional loans,
6 decimals), and 20% deJAAA (native Stellar AAA CLOs, 18 decimals). None of the four legs rely on
token reward subsidies. The three EVM assets bridge from Arbitrum Sepolia (EID 40231) to Stellar
Testnet (EID 40600) through LayerZero V2 OFT contracts, and `BaseRatePusher` sends their ERC-4626
exchange rates to `CrossChainRateOracle` on Stellar. Open it directly at
[halley.finance/?vault=omnichain-yield](https://halley.finance/?vault=omnichain-yield).

## Architecture

All-Weather uses the right side with RedStone (or the Testnet stress oracle). Omnichain Yield adds
the LayerZero V2 bridge and rate oracle on the left.

```text
Arbitrum Sepolia (EID 40231)                 Stellar Testnet (EID 40600)
----------------------------                 ---------------------------
ERC-4626 vaults                              CrossChainOft (6 or 8 dec)
(sUSDai, sUSDe, syrupUSDC)  --LZ V2 OFT-->   (hSUSDAI, hSUSDE, hSYRUPUSDC)
        |                                                |
        v                                                v
BaseRatePusher              --LZ V2 msg-->   CrossChainRateOracle (SEP-40)
                                                         |
                                                         v
USDC <--> BasketZapper <--> DEX pools <----> ElasticVault (eUSD / hyUSD)
               |                                         |
               |                                         v
               |                             WeUsd wrapper (weUSD / hYIELD)
               |                                         |
               +---------------------------------------->+
                                                         v
                                             TrancheVault (sUSD / syUSD)
                                               + XBasketToken (xBASKET / xYIELD)
```

## How it works

- **Minting and redeeming do not use prices.** You deposit or receive your proportional share of
  each asset in the pool, so oracle updates never move collateral between holders.
- **Redemptions always finish.** If one collateral token cannot transfer, the vault delivers the
  other assets and records a claim you can collect later.
- **Circuit breakers guard price updates.** Per-asset deviation limits and hard bounds block
  sudden moves until a matching observation confirms them after 15 minutes.

## Try it in 60 seconds

1. Open [halley.finance](https://halley.finance), select **Connect wallet**, and pick **Browser
   wallet** (no extension needed, funded with Testnet XLM).
2. Open **All-Weather** (or **Omnichain Yield**), select **Request 1,000 USDC**, and confirm.
3. Mint any of the four vault tokens in one transaction with USDC.
4. Switch between **All-Weather** and **Omnichain Yield**, check **Tranches** to compare payoffs,
   and open **Proofs** to inspect the Lean theorems.

## Lean proofs

387 theorems in Lean 4.37.1 check the accounting models for the reserve vault, wrapper, and
tranche pool, using only Lean's standard axioms (`Classical.choice`, `Quot.sound`, `propext`).
1,640 calls recorded from the Rust contracts replay in Lean with matching outputs (480 vault
calls, 600 price syncs, and 560 tranche pool steps), alongside 9 contract tests for status changes
and admin actions.

| Property | Theorems |
| --- | --- |
| No coalition can extract value from the vault, regardless of oracle prices, and backing per share never falls. | `no_coalition_profits`, `backing_never_falls` |
| Redemptions, unwraps, and claims stay open regardless of pauses, price holds, or blocked token transfers. | `redemption_is_always_open`, `unwrap_never_blocked`, `claim_is_payable` |
| Junior takes losses first, shortfalls split equally across senior shares, and senior exits stay open. | `losses_hit_xbasket_first`, `shortfall_is_shared_equally`, `exit_is_always_open` |
| Yield payouts, senior mints, and junior exits leave at least 115% coverage, and overflows only refuse deposits. | `payout_leaves_115_percent`, `an_overflow_only_refuses`, `only_deposits_can_overflow` |
| Vault and tranche guarantees hold together when the pool runs on top of the wrapper. | `run_is_a_vault_run`, `run_is_a_pool_run`, `weusd_is_backed` |

The proofs cover handwritten accounting models, not compiled WASM, oracle accuracy, signatures, or
DEX swaps. Worked edge cases and assumptions live in [proofs/README.md](proofs/README.md). You can
browse every theorem in the app without installing Lean at
[halley.finance/#proofs](https://halley.finance/#proofs).

## Testnet deployments

### All-Weather (Stellar Testnet)

| Contract | Address |
| --- | --- |
| eUSD vault | [`CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B`](https://stellar.expert/explorer/testnet/contract/CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B) |
| weUSD wrapper | [`CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU`](https://stellar.expert/explorer/testnet/contract/CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU) |
| sUSD and tranche pool | [`CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ`](https://stellar.expert/explorer/testnet/contract/CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ) |
| xBASKET | [`CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP`](https://stellar.expert/explorer/testnet/contract/CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP) |
| BasketZapper | [`CAGUVJIF3WX3KPCFBEU6UTBOV2IYFAKYPKJ4ZWEFLUQJW22DGHG6XCZN`](https://stellar.expert/explorer/testnet/contract/CAGUVJIF3WX3KPCFBEU6UTBOV2IYFAKYPKJ4ZWEFLUQJW22DGHG6XCZN) |

See [deployments/all-weather-testnet.json](deployments/all-weather-testnet.json) for the full manifest.

### Omnichain Yield (Stellar Testnet and Arbitrum Sepolia)

| Contract | Network | Address |
| --- | --- | --- |
| hyUSD vault | Stellar Testnet | [`CBFM4CD4BBLNA5JZHBNBGNGXJCJBSEZDEN5I4VWGYP7N4IKPJO7JIJLT`](https://stellar.expert/explorer/testnet/contract/CBFM4CD4BBLNA5JZHBNBGNGXJCJBSEZDEN5I4VWGYP7N4IKPJO7JIJLT) |
| hYIELD wrapper | Stellar Testnet | [`CAFO3XVLKCYWLC6YVN7BNHKMG3UEU2GYKDA2PGSYRS7PHNWG3BKI25CN`](https://stellar.expert/explorer/testnet/contract/CAFO3XVLKCYWLC6YVN7BNHKMG3UEU2GYKDA2PGSYRS7PHNWG3BKI25CN) |
| syUSD and tranche pool | Stellar Testnet | [`CBMN7P25PDIQ6SCMYW24ZXY4FF76AHHL2HTAELUI7O4EEZTA57E3HDTD`](https://stellar.expert/explorer/testnet/contract/CBMN7P25PDIQ6SCMYW24ZXY4FF76AHHL2HTAELUI7O4EEZTA57E3HDTD) |
| xYIELD | Stellar Testnet | [`CB66HICKUQOP4ZF42RJFRKV6OJZTEKBAKJR4ANSSPA64NTYL25SIS47V`](https://stellar.expert/explorer/testnet/contract/CB66HICKUQOP4ZF42RJFRKV6OJZTEKBAKJR4ANSSPA64NTYL25SIS47V) |
| BasketZapper | Stellar Testnet | [`CDIAZXMMYOCL2JCFJDKBEYLJHDSIKG2VIS3T7S256BOKI7BJX54LPT2D`](https://stellar.expert/explorer/testnet/contract/CDIAZXMMYOCL2JCFJDKBEYLJHDSIKG2VIS3T7S256BOKI7BJX54LPT2D) |
| CrossChainRateOracle | Stellar Testnet | [`CDQRGXOJU6YLXB4XKATAURGZK6JDSS74WE3R4O47ZG7E4KEVZ277WOX5`](https://stellar.expert/explorer/testnet/contract/CDQRGXOJU6YLXB4XKATAURGZK6JDSS74WE3R4O47ZG7E4KEVZ277WOX5) |
| BaseRatePusher | Arbitrum Sepolia | [`0x46d1dFa0E644027Edd3DEf1C066E4cc89f018B4e`](https://sepolia.arbiscan.io/address/0x46d1dFa0E644027Edd3DEf1C066E4cc89f018B4e) |
| YieldOFTAdapter (sUSDai) | Arbitrum Sepolia | [`0xa0777A1e39Ffa786e1861e49367ADe87AAdd2e3A`](https://sepolia.arbiscan.io/address/0xa0777A1e39Ffa786e1861e49367ADe87AAdd2e3A) |
| YieldOFTAdapter (sUSDe) | Arbitrum Sepolia | [`0x89E8833a2074Ec5B3F6347629194A73515586134`](https://sepolia.arbiscan.io/address/0x89E8833a2074Ec5B3F6347629194A73515586134) |
| YieldOFTAdapter6 (syrupUSDC) | Arbitrum Sepolia | [`0xd5b9E809E77626f9509C224523C8BA403f2b3225`](https://sepolia.arbiscan.io/address/0xd5b9E809E77626f9509C224523C8BA403f2b3225) |

The end-to-end smoke test pushed a +1% EVM yield update over LayerZero V2
([LayerZero Scan](https://testnet.layerzeroscan.com/tx/0x6a2f69056e05c6aedc66f3237d9a230e13c843be050a97c37638401219f519f5)),
rebased `hYIELD`, and settled a 75/25 epoch on `syUSD` and `xYIELD`. See
[deployments/omnichain-tranched-testnet.json](deployments/omnichain-tranched-testnet.json) for the
full manifest and transaction hashes.

## Development

```sh
make check                                # Soroban contracts: format, clippy, build, test
make bench-budget                         # Soroban resource budget with 8 assets
cd evm && forge test                      # EVM OFT adapters and rate pusher
cd frontend && pnpm install && pnpm dev   # web app at localhost:3000
cd proofs && ./check.sh                   # Lean 4 proofs
```

- `contracts/`: Soroban vault, wrapper, tranche pool, zapper, LayerZero OFT, cross-chain rate
  oracle, and Testnet mocks
- `evm/`: Foundry contracts for `YieldOFTAdapter`, `YieldOFTAdapter6`, `BaseRatePusher`, and mocks
- [`frontend/`](frontend/README.md): Next.js web app deployed on Cloudflare Workers
- [`proofs/`](proofs/README.md): Lean 4 accounting proofs and Rust call recorder
- `scripts/`, `deployments/`: deployment scripts and Testnet manifests

## Documentation

Start with [Halley Docs](https://halley.finance/docs) for the
[first mint walkthrough](https://halley.finance/docs/quickstart), [vault comparison](https://halley.finance/docs/vaults),
[interactive tranche example](https://halley.finance/docs/tranches#example) and
[Testnet contract directory](https://halley.finance/docs/contracts).

- [docs/protocol.md](docs/protocol.md): accounting math, rounding rules, tranche settlement, storage layout, and contract errors
- [docs/oracles-and-safety.md](docs/oracles-and-safety.md): SEP-40 pricing, circuit breaker state machine, non-`Live` gating, and threat model
- [docs/omnichain.md](docs/omnichain.md): LayerZero V2 OFT and rate oracle architecture, 6-dec lossless bridging, and Mainnet migration path
- [docs/zapper-and-budgets.md](docs/zapper-and-budgets.md): atomic USDC zapper routing, WASM sizes, and live Soroban resource measurements
- [proofs/README.md](proofs/README.md): Lean 4 theorem list, replay checks, assumptions, and known limits
- [frontend/README.md](frontend/README.md): web app setup, test suite, and Cloudflare Worker deployment
