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
  find Elastic -name '*.lean' | sort | xargs awk '
    /^namespace / { namespace = $2 }
    /^(@\[[^]]*\] )?theorem / {
      sub(/^(@\[[^]]*\] )?theorem /, ""); sub(/[ :({].*/, "")
      print "#print axioms " namespace "." $0
    }'
} > "$work/Axioms.lean"
written=$(grep -rhE '^ *(@\[[^]]*\] *)?((private|protected|public) +)*(theorem|lemma) ' --include='*.lean' Elastic | wc -l | tr -d ' ')
lake env lean "$work/Axioms.lean" > "$work/axioms.txt"
asked=$(grep -c '^#print' "$work/Axioms.lean")
answered=$(grep -cE "depends on axioms|does not depend on any axioms" "$work/axioms.txt")
used=$(tr -d '\n' < "$work/axioms.txt" | grep -oE 'axioms: \[[^]]*\]' | sed 's/axioms: //' | tr -d '[] ' | tr ',' '\n' | sort -u)
extra=""
for name in $used; do
  case $name in propext | Classical.choice | Quot.sound) ;; *) extra="$extra $name" ;; esac
done
if [ "$asked" -ne "$written" ] || [ "$asked" -ne "$answered" ] || [ -n "$extra" ]; then
  echo "FAILED: found $written theorems, asked about $asked, answered $answered, unexpected axioms: $extra"
  cat "$work/axioms.txt"; exit 1
fi

find Elastic -name '*.lean' ! -path '*Recorded*' ! -name Conformance.lean | sort |
  sed 's/\.lean$//; s|/|.|g' | xargs lake env leanchecker

echo "OK: $asked theorems checked; axioms used: $(tr '\n' ' ' <<< "$used")"
