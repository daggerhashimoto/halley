#!/usr/bin/env bash
# Deploys Testnet USDC, four mock SushiSwap V3 / Aquarius pools matching the
# live All-Weather Testnet vault in frontend/lib/testnet.json, and BasketZapper,
# then runs a live Testnet zap_in + zap_out smoke test and writes the "zapper"
# section into frontend/lib/testnet.json. Other contracts are untouched.
set -euo pipefail

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM_DIR="$ROOT_DIR/target/contracts"
MANIFEST="${STELLAR_MANIFEST:-$ROOT_DIR/frontend/lib/testnet.json}"
IDENTITY="${STELLAR_IDENTITY:-elastic-deployer}"
NETWORK="${STELLAR_NETWORK:-testnet}"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

[[ "$NETWORK" == "testnet" ]] || die "deploy-zapper-testnet.sh is strictly for Stellar Testnet."
command -v jq >/dev/null || die "jq is required."
command -v node >/dev/null || die "Node.js is required."
[[ -f "$MANIFEST" ]] || die "$MANIFEST not found."

LOG="$(mktemp)"
NEW_MANIFEST="$(mktemp)"
trap 'rm -f "$LOG" "$NEW_MANIFEST"' EXIT

from_manifest() {
  jq -er "$1" "$MANIFEST" || die "$1 is missing from $MANIFEST."
}

view() {
  local id="$1" result
  shift
  for _ in 1 2 3; do
    if result="$(stellar contract invoke --id "$id" --source-account "$IDENTITY" \
      --network testnet --send no -- "$@" 2>"$LOG" | tail -n 1)" && [[ -n "$result" ]]; then
      echo "$result"
      return
    fi
    sleep 2
  done
  cat "$LOG" >&2
  die "could not read '$*' from $id."
}

send() {
  local id="$1" result
  shift
  if ! result="$(stellar contract invoke --id "$id" --source-account "$IDENTITY" \
    --network testnet --send yes -- "$@" 2>"$LOG" | tail -n 1)"; then
    cat "$LOG" >&2
    die "'$1' failed on $id."
  fi
  echo "$result"
}

tx_hash_from_log() {
  grep -Eo '[0-9a-f]{64}' "$LOG" | tail -n 1 || true
}

deploy_contract() {
  local wasm="$1" salt="$2" result
  shift 2
  if ! result="$(stellar contract deploy --wasm "$wasm" --salt "$salt" \
    --source-account "$IDENTITY" --network testnet -- "$@" 2>"$LOG" | tail -n 1)"; then
    cat "$LOG" >&2
    die "deploying $(basename "$wasm") failed."
  fi
  echo "$result"
}

wasm_sha256() {
  shasum -a 256 "$1" | awk '{print $1}'
}

echo "==> [1/6] Ensuring optimized WASMs exist..."
make -C "$ROOT_DIR" build-wasm-root >/dev/null

ADMIN="$(stellar keys address "$IDENTITY")"
EUSD="$(from_manifest '.contracts.elasticVault')"
WEUSD="$(from_manifest '.contracts.weUsd')"
TRANCHE="$(from_manifest '.riskSplit.trancheVault')"
DEJAAA="$(from_manifest '.contracts.tokens.deJAAA')"
DEJTRSY="$(from_manifest '.contracts.tokens.deJTRSY')"
CETES="$(from_manifest '.contracts.tokens.CETES')"
XAUM="$(from_manifest '.contracts.tokens.XAUM')"

echo "    Admin:        $ADMIN"
echo "    ElasticVault: $EUSD"
echo "    WeUsd:        $WEUSD"
echo "    TrancheVault: $TRANCHE"

SALT_PREFIX="$(date +%s)"
salt_hex() {
  printf '%s-%s' "$SALT_PREFIX" "$1" | shasum -a 256 | awk '{print $1}'
}

echo "==> [2/6] Deploying Testnet USDC (7-decimal MockToken)..."
USDC="${EXISTING_USDC:-$(deploy_contract "$WASM_DIR/mock_token.wasm" "$(salt_hex usdc)" \
  --admin "$ADMIN" --decimals 7 --name "USD Coin" --symbol "USDC")}"
echo "    USDC:         $USDC"

echo "==> [3/6] Deploying 4 Testnet DEX pools (3 SushiSwap V3 + 1 Aquarius)..."
POOL_DEJAAA="${EXISTING_POOL_DEJAAA:-$(deploy_contract "$WASM_DIR/mock_sushi_pool.wasm" "$(salt_hex pool-dejaaa)" \
  --token0 "$USDC" --token1 "$DEJAAA" --fee_bps 5)}"
echo "    Sushi deJAAA/USDC (t0=USDC):     $POOL_DEJAAA"

POOL_DEJTRSY="${EXISTING_POOL_DEJTRSY:-$(deploy_contract "$WASM_DIR/mock_sushi_pool.wasm" "$(salt_hex pool-dejtrsy)" \
  --token0 "$DEJTRSY" --token1 "$USDC" --fee_bps 5)}"
echo "    Sushi deJTRSY/USDC (t1=USDC):    $POOL_DEJTRSY"

POOL_CETES="${EXISTING_POOL_CETES:-$(deploy_contract "$WASM_DIR/mock_aquarius_pool.wasm" "$(salt_hex pool-cetes)" \
  --token0 "$CETES" --token1 "$USDC" --fee_bps 10)}"
echo "    Aquarius CETES/USDC (idx 1->0):  $POOL_CETES"

POOL_XAUM="${EXISTING_POOL_XAUM:-$(deploy_contract "$WASM_DIR/mock_sushi_pool.wasm" "$(salt_hex pool-xaum)" \
  --token0 "$USDC" --token1 "$XAUM" --fee_bps 5)}"
echo "    Sushi XAUM/USDC (t0=USDC):       $POOL_XAUM"

if [[ -z "${SKIP_SEED:-}" ]]; then
  echo "==> [4/6] Seeding pools to match live Testnet vault prices..."
  # deJAAA ($1.06052657): $2.07M USDC + 1,951,860.6 deJAAA (18 dec)
  send "$USDC"    faucet_mint --to "$POOL_DEJAAA"  --amount 20700000000000 >/dev/null
  send "$DEJAAA"  faucet_mint --to "$POOL_DEJAAA"  --amount 1951860600000000000000000 >/dev/null
  # deJTRSY ($1.04599945): $2.085M USDC + 1,993,308.8 deJTRSY (18 dec)
  send "$USDC"    faucet_mint --to "$POOL_DEJTRSY" --amount 20850000000000 >/dev/null
  send "$DEJTRSY" faucet_mint --to "$POOL_DEJTRSY" --amount 1993308800000000000000000 >/dev/null
  # CETES ($0.06042600): $1.115M USDC + 18,452,321.8 CETES (7 dec)
  send "$USDC"    faucet_mint --to "$POOL_CETES"   --amount 11150000000000 >/dev/null
  send "$CETES"   faucet_mint --to "$POOL_CETES"   --amount 184523218000000 >/dev/null
  # XAUM ($3,635.83): $500k USDC + 137.520181 XAUM (9 dec)
  send "$USDC"    faucet_mint --to "$POOL_XAUM"    --amount 5000000000000 >/dev/null
  send "$XAUM"    faucet_mint --to "$POOL_XAUM"    --amount 137520181000 >/dev/null
  echo "    Seeded all 4 pools."
fi

echo "==> [5/6] Deploying BasketZapper..."
ROUTES_JSON="$(jq -cn \
  --arg p0 "$POOL_DEJAAA" \
  --arg p1 "$POOL_DEJTRSY" \
  --arg p2 "$POOL_CETES" \
  --arg p3 "$POOL_XAUM" \
  '[
    {"SushiV3":  {"pool": $p0, "usdc_is_token0": true}},
    {"SushiV3":  {"pool": $p1, "usdc_is_token0": false}},
    {"Aquarius": {"pool": $p2, "usdc_idx": 1, "asset_idx": 0}},
    {"SushiV3":  {"pool": $p3, "usdc_is_token0": true}}
  ]')"

ZAPPER="${EXISTING_ZAPPER:-$(deploy_contract "$WASM_DIR/basket_zapper.wasm" "$(salt_hex basket-zapper)" \
  --admin "$ADMIN" --usdc "$USDC" --eusd "$EUSD" --weusd "$WEUSD" \
  --tranche_vault "\"$TRANCHE\"" --routes "$ROUTES_JSON")}"
echo "    BasketZapper: $ZAPPER"

echo "==> [6/6] Running live Testnet smoke test (USDC -> eUSD -> USDC)..."
SHARES_OUT="500000000000000" # 50 eUSD shares
QUOTE_IN="$(view "$ZAPPER" preview_zap_in --target 0 --shares_out "$SHARES_OUT")"
echo "    preview_zap_in(50 eUSD): $QUOTE_IN"

MAX_USDC="$(node -e "const q=$QUOTE_IN; console.log((BigInt(q.total_usdc_in) * 102n / 100n + 1000000n).toString())")"
LEG_CAPS="$(node -e "const q=$QUOTE_IN; console.log(JSON.stringify(q.usdc_per_leg.map(x => (BigInt(x)*102n/100n + 100000n).toString())))")"
DEADLINE="$(( $(date +%s) + 300 ))"

send "$USDC" faucet_mint --to "$ADMIN" --amount "$MAX_USDC" >/dev/null
ZAP_IN_RES="$(send "$ZAPPER" zap_in \
  --user "$ADMIN" --target 0 --shares_out "$SHARES_OUT" \
  --max_usdc_in "$MAX_USDC" --max_usdc_per_leg "$LEG_CAPS" \
  --min_target_out "$SHARES_OUT" --deadline "$DEADLINE")"
TX_IN="$(tx_hash_from_log)"
echo "    zap_in confirmed ($TX_IN): $ZAP_IN_RES"

QUOTE_OUT="$(view "$ZAPPER" preview_zap_out --source 0 --amount_in "$SHARES_OUT")"
MIN_USDC="$(node -e "const q=$QUOTE_OUT; console.log((BigInt(q.total_usdc_out) * 98n / 100n).toString())")"
LEG_FLOORS="$(node -e "const q=$QUOTE_OUT; console.log(JSON.stringify(q.usdc_per_leg.map(x => (BigInt(x)*98n/100n).toString())))")"

ZAP_OUT_RES="$(send "$ZAPPER" zap_out \
  --user "$ADMIN" --source 0 --amount_in "$SHARES_OUT" \
  --min_usdc_out "$MIN_USDC" --min_usdc_per_leg "$LEG_FLOORS" \
  --deadline "$DEADLINE")"
TX_OUT="$(tx_hash_from_log)"
echo "    zap_out confirmed ($TX_OUT): $ZAP_OUT_RES"

DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
ZAPPER_SHA="$(wasm_sha256 "$WASM_DIR/basket_zapper.wasm")"
SUSHI_SHA="$(wasm_sha256 "$WASM_DIR/mock_sushi_pool.wasm")"
AQUA_SHA="$(wasm_sha256 "$WASM_DIR/mock_aquarius_pool.wasm")"

DEPLOY_MANIFEST="$ROOT_DIR/deployments/all-weather-testnet.json"
NEW_DEPLOY="$(mktemp)"

jq \
  --arg deployedAt "$DEPLOYED_AT" \
  --arg usdc "$USDC" \
  --arg contract "$ZAPPER" \
  --arg p0 "$POOL_DEJAAA" \
  --arg p1 "$POOL_DEJTRSY" \
  --arg p2 "$POOL_CETES" \
  --arg p3 "$POOL_XAUM" \
  --arg txIn "$TX_IN" \
  --arg txOut "$TX_OUT" \
  --arg zSha "$ZAPPER_SHA" \
  --arg sSha "$SUSHI_SHA" \
  --arg aSha "$AQUA_SHA" \
  '.zapper = {
    deployedAtUtc: $deployedAt,
    usdc: $usdc,
    contract: $contract,
    pools: {
      deJAAA:  { venue: "SushiV3",  pool: $p0, feeBps: 5 },
      deJTRSY: { venue: "SushiV3",  pool: $p1, feeBps: 5 },
      CETES:   { venue: "Aquarius", pool: $p2, feeBps: 10 },
      XAUM:    { venue: "SushiV3",  pool: $p3, feeBps: 5 }
    },
    smokeTests: {
      zapInTx: $txIn,
      zapOutTx: $txOut
    },
    wasmSha256: {
      basketZapper: $zSha,
      mockSushiPool: $sSha,
      mockAquariusPool: $aSha
    }
  }' "$DEPLOY_MANIFEST" > "$NEW_DEPLOY"
mv "$NEW_DEPLOY" "$DEPLOY_MANIFEST"

jq \
  --arg usdc "$USDC" \
  --arg contract "$ZAPPER" \
  --arg p0 "$POOL_DEJAAA" \
  --arg p1 "$POOL_DEJTRSY" \
  --arg p2 "$POOL_CETES" \
  --arg p3 "$POOL_XAUM" \
  '.zapper = {
    usdc: $usdc,
    contract: $contract,
    pools: {
      deJAAA:  { venue: "SushiV3",  pool: $p0, feeBps: 5 },
      deJTRSY: { venue: "SushiV3",  pool: $p1, feeBps: 5 },
      CETES:   { venue: "Aquarius", pool: $p2, feeBps: 10 },
      XAUM:    { venue: "SushiV3",  pool: $p3, feeBps: 5 }
    }
  }' "$MANIFEST" > "$NEW_MANIFEST"
mv "$NEW_MANIFEST" "$MANIFEST"
echo "==> Updated $DEPLOY_MANIFEST and $MANIFEST with live Testnet Zapper deployment."
