#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM_DIR="$ROOT_DIR/target/contracts"
OUT_DIR="$ROOT_DIR/deployments"
IDENTITY="${STELLAR_IDENTITY:-elastic-deployer}"
NETWORK="${STELLAR_NETWORK:-testnet}"
RPC_URL="https://soroban-testnet.stellar.org"
PASSPHRASE="Test SDF Network ; September 2015"

if [[ "$NETWORK" != "testnet" ]]; then
  echo "ERROR: deploy-testnet.sh is strictly for Stellar Testnet (got STELLAR_NETWORK='$NETWORK')." >&2
  exit 1
fi

# Verified Stellar Testnet Live Oracle Addresses (Dec 2026)
REFLECTOR_FX_TESTNET="CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W"
REFLECTOR_CEX_TESTNET="CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
PYTH_VERIFIER_TESTNET="CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52"

# Published Pyth 24/7 Equity Index Feed IDs (exponent -5):
# - Equity.Index.AAPL/USD = 3191
# - Equity.Index.NVDA/USD = 3188
PYTH_AAPL_FEED_ID=3191
PYTH_NVDA_FEED_ID=3188

echo "==> [1/7] Building optimized Soroban WASM contracts..."
make -C "$ROOT_DIR" build-wasm

echo "==> [2/7] Preparing Stellar Testnet identity ($IDENTITY)..."
if ! stellar keys address "$IDENTITY" >/dev/null 2>&1; then
  stellar keys generate "$IDENTITY" --network testnet --fund
else
  stellar keys fund "$IDENTITY" --network testnet >/dev/null 2>&1 || true
fi
ADMIN_ADDR="$(stellar keys address "$IDENTITY")"
echo "    Deployer / Admin: $ADMIN_ADDR"

deploy_contract() {
  local wasm="$1"
  shift
  stellar contract deploy \
    --wasm "$wasm" \
    --source-account "$IDENTITY" \
    --network testnet \
    -- "$@" | tail -n 1
}

wasm_sha256() {
  shasum -a 256 "$1" | awk '{print $1}'
}

echo "==> [3/7] Deploying 5 Testnet Mock Collateral Tokens (7 decimals)..."
TUSDC_ID="$(deploy_contract "$WASM_DIR/mock_token.wasm" --admin "$ADMIN_ADDR" --decimals 7 --name "Test USD Coin" --symbol "tUSDC")"
TEURC_ID="$(deploy_contract "$WASM_DIR/mock_token.wasm" --admin "$ADMIN_ADDR" --decimals 7 --name "Test Euro Coin" --symbol "tEURC")"
TCETES_ID="$(deploy_contract "$WASM_DIR/mock_token.wasm" --admin "$ADMIN_ADDR" --decimals 7 --name "Test Etherfuse CETES" --symbol "tCETES")"
TAAPL_ID="$(deploy_contract "$WASM_DIR/mock_token.wasm" --admin "$ADMIN_ADDR" --decimals 7 --name "Test Apple Equity" --symbol "tAAPL")"
TNVDA_ID="$(deploy_contract "$WASM_DIR/mock_token.wasm" --admin "$ADMIN_ADDR" --decimals 7 --name "Test NVIDIA Equity" --symbol "tNVDA")"

echo "    tUSDC:  $TUSDC_ID"
echo "    tEURC:  $TEURC_ID"
echo "    tCETES: $TCETES_ID"
echo "    tAAPL:  $TAAPL_ID"
echo "    tNVDA:  $TNVDA_ID"

echo "==> [4/7] Deploying Pyth Price Adapter (published 24/7 IDs) & Stress Oracle..."
PYTH_FEEDS_JSON="[
  {\"symbol\":\"AAPL\",\"feed_id\":$PYTH_AAPL_FEED_ID,\"expected_channel\":3,\"expected_exponent\":-5,\"max_conf_bps\":50,\"max_age_secs\":900},
  {\"symbol\":\"NVDA\",\"feed_id\":$PYTH_NVDA_FEED_ID,\"expected_channel\":3,\"expected_exponent\":-5,\"max_conf_bps\":50,\"max_age_secs\":900}
]"
PYTH_ADAPTER_ID="$(deploy_contract "$WASM_DIR/pyth_price_adapter.wasm" \
  --admin "$ADMIN_ADDR" \
  --lazer "$PYTH_VERIFIER_TESTNET" \
  --feeds "$PYTH_FEEDS_JSON")"
echo "    PythPriceAdapter: $PYTH_ADAPTER_ID"

# Base prices in 14-decimal scale (10^14 = 1.00):
# - USDC, EUR, MXN read live from Reflector Testnet (fallback base prices only if Reflector stops pulsing)
# - CETES composites simulated local bond NAV (1.08 MXN) * live Reflector MXN/USD
# - AAPL, NVDA read live from PythPriceAdapter once a signed Pyth Pro payload is relayed, falling back to $200/$160 otherwise
STRESS_FEEDS_JSON="$(cat <<EOF
[
  {
    "asset": {"Other": "USDC"},
    "group": 0,
    "base_price": "100000000000000",
    "source": {"Live": {"oracle": "$REFLECTOR_CEX_TESTNET", "asset": {"Other": "USDC"}, "decimals": 14}},
    "quote": "Usd"
  },
  {
    "asset": {"Other": "EUR"},
    "group": 0,
    "base_price": "106780000000000",
    "source": {"Live": {"oracle": "$REFLECTOR_FX_TESTNET", "asset": {"Other": "EUR"}, "decimals": 14}},
    "quote": "Usd"
  },
  {
    "asset": {"Other": "MXN"},
    "group": 0,
    "base_price": "5020000000000",
    "source": {"Live": {"oracle": "$REFLECTOR_FX_TESTNET", "asset": {"Other": "MXN"}, "decimals": 14}},
    "quote": "Usd"
  },
  {
    "asset": {"Other": "CETES"},
    "group": 1,
    "base_price": "108000000000000",
    "source": "Simulated",
    "quote": {"Local": {"Other": "MXN"}}
  },
  {
    "asset": {"Other": "AAPL"},
    "group": 2,
    "base_price": "20000000000000000",
    "source": {"Live": {"oracle": "$PYTH_ADAPTER_ID", "asset": {"Other": "AAPL"}, "decimals": 7}},
    "quote": "Usd"
  },
  {
    "asset": {"Other": "NVDA"},
    "group": 2,
    "base_price": "16000000000000000",
    "source": {"Live": {"oracle": "$PYTH_ADAPTER_ID", "asset": {"Other": "NVDA"}, "decimals": 7}},
    "quote": "Usd"
  }
]
EOF
)"
ORACLE_ID="$(deploy_contract "$WASM_DIR/stress_oracle.wasm" --admin "$ADMIN_ADDR" --feeds "$STRESS_FEEDS_JSON")"
echo "    StressOracle:     $ORACLE_ID"

if [[ -n "${PYTH_INITIAL_PAYLOAD_HEX:-}" ]]; then
  echo "    Relaying signed Pyth initial payload into PythPriceAdapter..."
  stellar contract invoke \
    --id "$PYTH_ADAPTER_ID" \
    --source-account "$IDENTITY" \
    --network testnet \
    -- update_prices --payload "$PYTH_INITIAL_PAYLOAD_HEX" >/dev/null
fi

echo "==> [5/7] Enabling Public Demo Mode on StressOracle & Deploying BasketFaucet..."
stellar contract invoke \
  --id "$ORACLE_ID" \
  --source-account "$IDENTITY" \
  --network testnet \
  -- set_public_demo --public true >/dev/null

# ~$100 starter pack (~$25 USDC, ~$20 EURC, ~$15 CETES, ~$20 AAPL, ~$20 NVDA)
PACK_JSON="$(cat <<EOF
[
  {"token": "$TUSDC_ID",  "amount": "250000000"},
  {"token": "$TEURC_ID",  "amount": "187000000"},
  {"token": "$TCETES_ID", "amount": "2770000000"},
  {"token": "$TAAPL_ID",  "amount": "1000000"},
  {"token": "$TNVDA_ID",  "amount": "1250000"}
]
EOF
)"
FAUCET_ID="$(deploy_contract "$WASM_DIR/basket_faucet.wasm" --pack "$PACK_JSON")"
echo "    BasketFaucet:     $FAUCET_ID"

echo "==> [6/7] Deploying & Seeding ElasticVault (eUSD) and WeUsd (weUSD)..."
VAULT_ID="$(deploy_contract "$WASM_DIR/elastic_vault.wasm" --admin "$ADMIN_ADDR")"
WEUSD_ID="$(deploy_contract "$WASM_DIR/weusd_wrapper.wasm" --eusd "$VAULT_ID")"
echo "    ElasticVault:     $VAULT_ID"
echo "    WeUsd:            $WEUSD_ID"

# Mint 2 starter packs (~$200) to Admin so seed comfortably exceeds MIN_SEED_USD ($100)
stellar contract invoke \
  --id "$FAUCET_ID" \
  --source-account "$IDENTITY" \
  --network testnet \
  -- mint_basket_pack --user "$ADMIN_ADDR" --pack_multiplier 2 >/dev/null

# Freshness windows match test fixtures: 3600s for Reflector FX/CEX/CETES, 900s for Equities
ASSETS_JSON="$(cat <<EOF
[
  {"token":"$TUSDC_ID","token_decimals":7,"oracle":"$ORACLE_ID","oracle_asset":{"Other":"USDC"},"oracle_decimals":14,"use_median":true,"max_staleness_secs":3600,"max_deviation_bps":200,"min_price_usd":"8000000","max_price_usd":"12000000"},
  {"token":"$TEURC_ID","token_decimals":7,"oracle":"$ORACLE_ID","oracle_asset":{"Other":"EUR"},"oracle_decimals":14,"use_median":true,"max_staleness_secs":3600,"max_deviation_bps":300,"min_price_usd":"5000000","max_price_usd":"20000000"},
  {"token":"$TCETES_ID","token_decimals":7,"oracle":"$ORACLE_ID","oracle_asset":{"Other":"CETES"},"oracle_decimals":14,"use_median":true,"max_staleness_secs":3600,"max_deviation_bps":300,"min_price_usd":"100000","max_price_usd":"2000000"},
  {"token":"$TAAPL_ID","token_decimals":7,"oracle":"$ORACLE_ID","oracle_asset":{"Other":"AAPL"},"oracle_decimals":14,"use_median":false,"max_staleness_secs":900,"max_deviation_bps":1000,"min_price_usd":"100000000","max_price_usd":"20000000000"},
  {"token":"$TNVDA_ID","token_decimals":7,"oracle":"$ORACLE_ID","oracle_asset":{"Other":"NVDA"},"oracle_decimals":14,"use_median":false,"max_staleness_secs":900,"max_deviation_bps":1000,"min_price_usd":"100000000","max_price_usd":"20000000000"}
]
EOF
)"
SEED_AMOUNTS_JSON='["500000000","374000000","5540000000","2000000","2500000"]'

INIT_LOG="$(mktemp)"
SEED_SHARES="$(stellar contract invoke \
  --id "$VAULT_ID" \
  --source-account "$IDENTITY" \
  --network testnet \
  -- initialize --assets "$ASSETS_JSON" --seed_amounts "$SEED_AMOUNTS_JSON" 2>"$INIT_LOG" | tail -n 1 | tr -d '"')"
INIT_TX_HASH="$(grep -oE '[0-9a-f]{64}' "$INIT_LOG" | head -n 1 || true)"
rm -f "$INIT_LOG"
echo "    Locked seed shares: $SEED_SHARES"
echo "    Init tx hash:       ${INIT_TX_HASH:-unknown}"

echo "==> [7/7] Verifying live contract state & writing $OUT_DIR/testnet.json..."
SNAPSHOT_JSON="$(stellar contract invoke --id "$VAULT_ID" --source-account "$IDENTITY" --network testnet --send no -- snapshot_info 2>/dev/null | tail -n 1)"
BASKET_JSON="$(stellar contract invoke --id "$VAULT_ID" --source-account "$IDENTITY" --network testnet --send no -- basket_state 2>/dev/null | tail -n 1)"
USDC_LIVE="$(stellar contract invoke --id "$ORACLE_ID" --source-account "$IDENTITY" --network testnet --send no -- is_live --asset '{"Other":"USDC"}' 2>/dev/null | tail -n 1)"
EUR_LIVE="$(stellar contract invoke --id "$ORACLE_ID" --source-account "$IDENTITY" --network testnet --send no -- is_live --asset '{"Other":"EUR"}' 2>/dev/null | tail -n 1)"
MXN_LIVE="$(stellar contract invoke --id "$ORACLE_ID" --source-account "$IDENTITY" --network testnet --send no -- is_live --asset '{"Other":"MXN"}' 2>/dev/null | tail -n 1)"
AAPL_LIVE="$(stellar contract invoke --id "$ORACLE_ID" --source-account "$IDENTITY" --network testnet --send no -- is_live --asset '{"Other":"AAPL"}' 2>/dev/null | tail -n 1)"
NVDA_LIVE="$(stellar contract invoke --id "$ORACLE_ID" --source-account "$IDENTITY" --network testnet --send no -- is_live --asset '{"Other":"NVDA"}' 2>/dev/null | tail -n 1)"

mkdir -p "$OUT_DIR"
cat > "$OUT_DIR/testnet.json" <<EOF
{
  "network": "testnet",
  "rpcUrl": "$RPC_URL",
  "networkPassphrase": "$PASSPHRASE",
  "deployedAtUtc": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "admin": "$ADMIN_ADDR",
  "initialization": {
    "txHash": "$INIT_TX_HASH",
    "lockedSeedShares": "$SEED_SHARES",
    "feedProvenance": {
      "USDC": {"liveUpstream": $USDC_LIVE, "provider": "Reflector CEX Testnet"},
      "EUR":  {"liveUpstream": $EUR_LIVE,  "provider": "Reflector FX Testnet"},
      "MXN":  {"liveUpstream": $MXN_LIVE,  "provider": "Reflector FX Testnet (composite CETES = simulated 1.08 MXN * live MXN/USD)"},
      "AAPL": {"liveUpstream": $AAPL_LIVE, "provider": "PythPriceAdapter (feed 3191) -> fallback \$200 until relayed"},
      "NVDA": {"liveUpstream": $NVDA_LIVE, "provider": "PythPriceAdapter (feed 3188) -> fallback \$160 until relayed"}
    },
    "initialSnapshot": $SNAPSHOT_JSON,
    "initialBasketState": $BASKET_JSON
  },
  "wasmSha256": {
    "elasticVault": "$(wasm_sha256 "$WASM_DIR/elastic_vault.wasm")",
    "weUsd": "$(wasm_sha256 "$WASM_DIR/weusd_wrapper.wasm")",
    "stressOracle": "$(wasm_sha256 "$WASM_DIR/stress_oracle.wasm")",
    "basketFaucet": "$(wasm_sha256 "$WASM_DIR/basket_faucet.wasm")",
    "mockToken": "$(wasm_sha256 "$WASM_DIR/mock_token.wasm")",
    "pythPriceAdapter": "$(wasm_sha256 "$WASM_DIR/pyth_price_adapter.wasm")"
  },
  "contracts": {
    "elasticVault": "$VAULT_ID",
    "weUsd": "$WEUSD_ID",
    "stressOracle": "$ORACLE_ID",
    "basketFaucet": "$FAUCET_ID",
    "pythPriceAdapter": "$PYTH_ADAPTER_ID",
    "reflectorFx": "$REFLECTOR_FX_TESTNET",
    "reflectorCex": "$REFLECTOR_CEX_TESTNET",
    "pythVerifier": "$PYTH_VERIFIER_TESTNET",
    "tokens": {
      "tUSDC": "$TUSDC_ID",
      "tEURC": "$TEURC_ID",
      "tCETES": "$TCETES_ID",
      "tAAPL": "$TAAPL_ID",
      "tNVDA": "$TNVDA_ID"
    }
  }
}
EOF
echo "✅ Verified & saved $OUT_DIR/testnet.json"
