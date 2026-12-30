# Velorum

A reserve on Stellar backed by a basket of tokenized assets. Deposit the basket to mint **eUSD**,
and redeem eUSD for the basket at any time.

**Try it on Stellar Testnet at [velorum.0ai.run](https://velorum.0ai.run) or [halley.finance](https://halley.finance).** Everything there uses test tokens. You can look around without a wallet.

| Token | What it is |
| --- | --- |
| eUSD | A share of the basket, shown in dollars. Your balance changes as the basket's price changes. |
| weUSD | Wrapped eUSD. Your balance stays fixed and the price of each token changes. |
| sUSD | The senior side of a weUSD pool. It has the first claim and earns 65% of weUSD's gains above the previous high, as far as 115% coverage allows. |
| xBASKET | The junior side. It absorbs losses first and keeps the remaining gains. |

eUSD follows the value of the basket, up and down, rather than a fixed dollar price. In the pool,
losses reach sUSD only after xBASKET is used up. xBASKET can be redeemed while the pool is above
115% coverage and prices are live.

**Zap** does it in one transaction with USDC: it buys the basket and mints any of the four tokens, or
redeems them back to USDC.

## How it works

- **Minting and redeeming don't use prices.** You deposit or receive your share of each asset in the pool, so prices never move assets between holders.
- **Redemptions always go through.** If one asset can't be delivered, the others are paid out and that one becomes a claim to collect later.
- **Circuit breakers keep the price feeds correct.** An unusually large price move triggers one, and the new price is checked before it applies.

The accounting is [proved in Lean](proofs/README.md), and its known limits are listed there.

## Testnet deployment

The basket started at 55% deJAAA (AAA-rated CLOs), 25% deJTRSY (US Treasury bills), 12% CETES
(Mexican Treasury bills) and 8% XAUM (gold). The tokens are mocks, and anyone can change the
simulated prices. On Mainnet, all four prices will come from [RedStone](https://www.redstone.finance).

| Contract | Address |
| --- | --- |
| eUSD vault | [`CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B`](https://stellar.expert/explorer/testnet/contract/CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B) |
| weUSD | [`CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU`](https://stellar.expert/explorer/testnet/contract/CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU) |
| sUSD and pool | [`CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ`](https://stellar.expert/explorer/testnet/contract/CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ) |
| xBASKET | [`CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP`](https://stellar.expert/explorer/testnet/contract/CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP) |
| Zap | [`CAGUVJIF3WX3KPCFBEU6UTBOV2IYFAKYPKJ4ZWEFLUQJW22DGHG6XCZN`](https://stellar.expert/explorer/testnet/contract/CAGUVJIF3WX3KPCFBEU6UTBOV2IYFAKYPKJ4ZWEFLUQJW22DGHG6XCZN) |

The [manifest](deployments/all-weather-testnet.json) has the rest.

## Development

```sh
make check                                          # contracts: format, lint, build, test
make bench-budget                                   # contracts: resource use with 8 assets
cd frontend && pnpm install && pnpm dev             # app at localhost:3000
cd proofs && ./check.sh                             # Lean proofs
```

- `contracts/`: the vault, wrapper, sUSD/xBASKET pool, zapper and Testnet mocks
- [`frontend/`](frontend/README.md): the web app
- [`proofs/`](proofs/README.md): the Lean proofs
- `scripts/`, `deployments/`: Testnet deployment and its addresses
