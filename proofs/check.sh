#!/bin/bash
# Checks every proof from source. Exits non-zero unless all of this holds:
#   1. everything builds, with warnings (such as `sorry`) treated as errors;
#   2. no source file uses an escape hatch around the kernel;
#   3. every theorem rests only on Lean's three standard axioms;
#   4. the compiled proofs pass Lean's kernel a second time, outside the build.
set -euo pipefail
cd "$(dirname "$0")"

lake build --wfail

if grep -rnwE 'sorry|admit|axiom|native_decide|unsafe|partial|opaque|extern|implemented_by|csimp|ofReduceBool|debug\.skipKernelTC' \
    --include='*.lean' Elastic Elastic.lean; then
  echo "FAILED: escape hatch found above"; exit 1
fi

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
{
  echo "import Elastic"
  echo "open Elastic Elastic.Limits"
  sed -nE 's/^(@\[[^]]*\] )?theorem ([^ :({]+).*/#print axioms \2/p' Elastic/*.lean
} > "$work/Axioms.lean"
lake env lean "$work/Axioms.lean" > "$work/axioms.txt"
asked=$(grep -c '^#print' "$work/Axioms.lean")
answered=$(grep -cE "depends on axioms|does not depend on any axioms" "$work/axioms.txt")
used=$(tr -d '\n' < "$work/axioms.txt" | grep -oE 'axioms: \[[^]]*\]' | sed 's/axioms: //' | tr -d '[] ' | tr ',' '\n' | sort -u)
extra=""
for name in $used; do
  case $name in propext | Classical.choice | Quot.sound) ;; *) extra="$extra $name" ;; esac
done
if [ "$asked" -ne "$answered" ] || [ -n "$extra" ]; then
  echo "FAILED: asked about $asked theorems, answered $answered, unexpected axioms: $extra"
  cat "$work/axioms.txt"; exit 1
fi

lake env leanchecker Elastic.Arith Elastic.Sum Elastic.Issuance Elastic.Model Elastic.Invariants \
  Elastic.Safety Elastic.Valuation Elastic.Breaker Elastic.Limits

echo "OK: $asked theorems checked; axioms used: $(tr '\n' ' ' <<< "$used")"
