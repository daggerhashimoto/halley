#!/usr/bin/env bash
# Deploys sUSD and xBASKET on top of the eUSD contracts recorded in
# deployments/all-weather-testnet.json, seeds them with ~$125 of weUSD, and adds
# them to that file. The eUSD contracts are only called, never redeployed.
set -euo pipefail

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM_DIR="$ROOT_DIR/target/contracts"
MANIFEST="${STELLAR_MANIFEST:-$ROOT_DIR/deployments/all-weather-testnet.json}"
IDENTITY="${STELLAR_IDENTITY:-elastic-deployer}"
NETWORK="${STELLAR_NETWORK:-testnet}"

# 7-decimal USD: $100 of senior and $25 of junior, a 125% collateral ratio.
SENIOR_SEED_USD=1000000000
JUNIOR_SEED_USD=250000000
MIN_CR_BPS=11500

die() {
  echo "ERROR: $*" >&2
  exit 1
}

[[ "$NETWORK" == "testnet" ]] || die "deploy-tranches-testnet.sh is strictly for Stellar Testnet (got STELLAR_NETWORK='$NETWORK')."
command -v jq >/dev/null || die "jq is required."
[[ -f "$MANIFEST" ]] || die "$MANIFEST not found; run frontend/scripts/deploy-all-weather.mjs --deploy first."

jq -e '.network == "testnet" and (.riskSplit == null)' "$MANIFEST" >/dev/null || die "Expected a Testnet manifest without sUSD and xBASKET."
command -v node >/dev/null || die "Node.js is required for exact token arithmetic."

LOG="$(mktemp)"
NEW_MANIFEST="$(mktemp)"
trap 'rm -f "$LOG" "$NEW_MANIFEST"' EXIT

from_manifest() {
  jq -er "$1" "$MANIFEST" || die "$1 is missing from $MANIFEST."
}

# Read-only call: simulated, never submitted, so it is safe to retry.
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

# Same, for a single string value.
view_raw() {
  local result
  result="$(view "$@")" || return 1
  jq -r . <<<"$result"
}

# Submitted once. $LOG keeps the CLI's output, which includes the tx hash.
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

echo "==> [1/6] Building optimized Soroban WASM contracts..."
make -C "$ROOT_DIR" build-wasm-root

echo "==> [2/6] Checking the live eUSD deployment..."
EUSD_ID="$(from_manifest .contracts.elasticVault)"
WEUSD_ID="$(from_manifest .contracts.weUsd)"
FAUCET_ID="$(from_manifest .contracts.basketFaucet)"
ADMIN_ADDR="$(stellar keys address "$IDENTITY")" || die "no local key named '$IDENTITY'."
stellar keys fund "$IDENTITY" --network testnet >/dev/null 2>&1 || true
echo "    Deployer / Admin: $ADMIN_ADDR"
echo "    ElasticVault:     $EUSD_ID"
echo "    WeUsd:            $WEUSD_ID"

# Seed at current prices: eUSD keeps its last valuation until somebody syncs it.
send "$EUSD_ID" sync_rebase >/dev/null
STATUS="$(view "$EUSD_ID" valuation_status)"
[[ "$STATUS" == "0" ]] || die "eUSD valuation is not Live (status $STATUS: 1 = partial, 2 = breaker tripped). A tripped breaker confirms on a sync 15 minutes later; rerun this script then. Nothing was deployed."

echo "==> [3/6] Preparing ~\$125 of weUSD..."
# weUSD is not worth $1, so ask the wrapper how much of it each seed needs.
SENIOR_WEUSD="$(view_raw "$WEUSD_ID" convert_to_shares --assets "$SENIOR_SEED_USD")"
JUNIOR_WEUSD="$(view_raw "$WEUSD_ID" convert_to_shares --assets "$JUNIOR_SEED_USD")"
TOTAL_WEUSD=$((SENIOR_WEUSD + JUNIOR_WEUSD))
HELD_WEUSD="$(view_raw "$WEUSD_ID" balance --account "$ADMIN_ADDR")"
MISSING_WEUSD=$((TOTAL_WEUSD - HELD_WEUSD))
echo "    Senior seed: $SENIOR_WEUSD raw weUSD"
echo "    Junior seed: $JUNIOR_WEUSD raw weUSD"

if ((MISSING_WEUSD > 0)); then
  AMOUNTS="$(view "$EUSD_ID" preview_mint_shares --shares_out "$MISSING_WEUSD")"
  TOKENS="$(view "$EUSD_ID" asset_configs | jq -c 'map(.token)')"
  PACK="$(view "$FAUCET_ID" pack)"
  # Preserve i128 values. 18-decimal token inputs exceed both shell integers and jq's safe range.
  BOUNDS="$(node -e '
    const [amounts, tokens, pack] = process.argv.slice(1).map(value => JSON.parse(value));
    const limits = amounts.map(amount => (BigInt(amount) * 101n + 99n) / 100n);
    const packs = limits.map((amount, i) => {
      const units = BigInt(pack.find(item => item.token === tokens[i]).amount);
      return Number((amount + units - 1n) / units);
    });
    console.log(JSON.stringify({ maxIn: limits.map(String), packs: Math.max(...packs) }));
  ' "$AMOUNTS" "$TOKENS" "$PACK")"
  MAX_IN="$(jq -c .maxIn <<<"$BOUNDS")"
  PACKS="$(jq -r .packs <<<"$BOUNDS")"
  echo "    Minting $MISSING_WEUSD eUSD shares from $PACKS faucet packs, then wrapping them..."
  send "$FAUCET_ID" mint_basket_pack --user "$ADMIN_ADDR" --pack_multiplier "$PACKS" >/dev/null
  send "$EUSD_ID" mint_shares --user "$ADMIN_ADDR" --shares_out "$MISSING_WEUSD" --max_in "$MAX_IN" >/dev/null
  send "$WEUSD_ID" wrap_shares --user "$ADMIN_ADDR" --shares "$MISSING_WEUSD" >/dev/null
fi

echo "==> [4/6] Deploying xBASKET and the TrancheVault..."
# Each pins the other's address at deployment, so the vault's is derived first.
VAULT_SALT="$(openssl rand -hex 32)"
EXPECTED_VAULT_ID="$(stellar contract id wasm --salt "$VAULT_SALT" --source-account "$IDENTITY" --network testnet)"
XBASKET_ID="$(deploy_contract "$WASM_DIR/xbasket_token.wasm" "$(openssl rand -hex 32)" --vault "$EXPECTED_VAULT_ID")"
echo "    XBasketToken:     $XBASKET_ID"
VAULT_ID="$(deploy_contract "$WASM_DIR/tranche_vault.wasm" "$VAULT_SALT" \
  --admin "$ADMIN_ADDR" --weusd "$WEUSD_ID" --xbasket "$XBASKET_ID")"
echo "    TrancheVault:     $VAULT_ID"
[[ "$VAULT_ID" == "$EXPECTED_VAULT_ID" ]] || die "the vault deployed at $VAULT_ID, but xBASKET is pinned to $EXPECTED_VAULT_ID."

echo "==> [5/6] Seeding \$100 senior + \$25 junior..."
send "$VAULT_ID" initialize --senior_weusd "$SENIOR_WEUSD" --junior_weusd "$JUNIOR_WEUSD" >/dev/null
INIT_TX_HASH="$(grep -oE '[0-9a-f]{64}' "$LOG" | head -n 1 || true)"
[[ -n "$INIT_TX_HASH" ]] || echo "    WARNING: no transaction hash found in the CLI output." >&2
LOCKED_SENIOR="$(view_raw "$VAULT_ID" locked_seed_shares)"
LOCKED_JUNIOR="$(view_raw "$XBASKET_ID" balance --account "$VAULT_ID")"
echo "    Locked sUSD shares: $LOCKED_SENIOR"
echo "    Locked xBASKET:     $LOCKED_JUNIOR"
echo "    Init tx hash:       ${INIT_TX_HASH:-unknown}"

echo "==> [6/6] Verifying live state & updating $MANIFEST..."
STATE="$(view "$VAULT_ID" tranche_state)"
[[ "$(view_raw "$XBASKET_ID" vault)" == "$VAULT_ID" ]] || die "xBASKET does not point back at the vault."
[[ "$(view_raw "$VAULT_ID" xbasket)" == "$XBASKET_ID" ]] || die "the vault points at another xBASKET."
[[ "$(view_raw "$VAULT_ID" weusd)" == "$WEUSD_ID" ]] || die "the vault holds another collateral."
[[ "$(view_raw "$VAULT_ID" eusd)" == "$EUSD_ID" ]] || die "the vault reads another eUSD."
jq -e --arg total "$TOTAL_WEUSD" --argjson min_cr "$MIN_CR_BPS" \
  --arg locked_senior "$LOCKED_SENIOR" --arg locked_junior "$LOCKED_JUNIOR" '
  .underlying_status == 0
  and .cr_bps >= $min_cr
  and .weusd_balance == $total
  and .total_senior_shares == $locked_senior
  and .total_junior_shares == $locked_junior
  and .eff_senior_nav_usd == .senior_nav_usd
  and (.junior_nav_usd | tonumber) > 0
' <<<"$STATE" >/dev/null || die "unexpected tranche_state: $STATE"
jq . <<<"$STATE"

jq --arg deployed_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg admin "$ADMIN_ADDR" \
  --arg vault "$VAULT_ID" \
  --arg xbasket "$XBASKET_ID" \
  --arg vault_sha "$(wasm_sha256 "$WASM_DIR/tranche_vault.wasm")" \
  --arg xbasket_sha "$(wasm_sha256 "$WASM_DIR/xbasket_token.wasm")" \
  --arg tx_hash "$INIT_TX_HASH" \
  --arg senior_weusd "$SENIOR_WEUSD" \
  --arg junior_weusd "$JUNIOR_WEUSD" \
  --arg locked_senior "$LOCKED_SENIOR" \
  --arg locked_junior "$LOCKED_JUNIOR" \
  --argjson state "$STATE" \
  '.riskSplit = {
    deployedAtUtc: $deployed_at,
    admin: $admin,
    contracts: {trancheVault: $vault, xBasket: $xbasket},
    wasmSha256: {trancheVault: $vault_sha, xBasket: $xbasket_sha},
    initialization: {
      txHash: $tx_hash,
      seniorWeUsd: $senior_weusd,
      juniorWeUsd: $junior_weusd,
      lockedSeniorShares: $locked_senior,
      lockedJuniorShares: $locked_junior,
      initialTrancheState: $state
    }
  }' "$MANIFEST" >"$NEW_MANIFEST"
# Written in full before the manifest is touched, so a failure cannot truncate it.
cat "$NEW_MANIFEST" >"$MANIFEST"
echo "✅ Verified & saved sUSD and xBASKET to $MANIFEST"
