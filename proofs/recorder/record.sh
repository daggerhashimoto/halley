#!/bin/bash
# Re-records executions of the Rust contracts into Elastic/Recorded, and reruns the
# counterexamples of Elastic/Limits.lean against them. Works in a temporary copy, so the
# contracts are not touched. The first run compiles the workspace.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/target/recorder}"

mkdir "$work/repo"
tar -C "$repo" -cf - Cargo.toml Cargo.lock contracts | tar -C "$work/repo" -xf -
src=$work/repo/contracts/elastic-vault/src
cp "$here"/{vault_runs,breaker_runs,limits}.rs "$src/test/"
printf '\nmod vault_runs;\nmod breaker_runs;\nmod limits;\n' >> "$src/test.rs"

cd "$work/repo"
LEAN_VAULT_OUT=$work/vault.txt LEAN_BREAKER_OUT=$work/breaker.txt \
  cargo test --locked -p elastic-vault -- --nocapture test::vault_runs test::breaker_runs test::limits
python3 "$here/to_lean.py" "$work" "$here/../Elastic/Recorded"
echo "Recorded. Now run ../check.sh"
