"""Turns the recorder's output into Lean modules, several so that they check in parallel.

usage: to_lean.py <recorder output> <proofs folder> Elastic|Elastic.Tranche
Replaces the recordings of that namespace only: eUSD's are `Elastic`, the pool's `Elastic.Tranche`."""
import pathlib
import sys

# Output file, the Lean type of its entries, and how many of them share a module.
RECORDINGS = {
    "Elastic": (("vault", "Recording", 2), ("breaker", "BreakerRecording", 2)),
    "Elastic.Tranche": (("tranche", "Recording", 2), ("launch", "Launch", 12)),
}
source, proofs, namespace = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3]
modules = {}
for file, kind, per_module in RECORDINGS[namespace]:
    first, *others = (source / f"{file}.txt").read_text().split(",\n  { ")
    runs = [first, *("  { " + run for run in others)]
    for start in range(0, len(runs), per_module):
        body = "\n".join(
            f"def {file}{start + i} : {kind} :=\n{run}\n\n"
            f"example : {file}{start + i}.matches = true := by decide +kernel\n"
            for i, run in enumerate(runs[start : start + per_module])
        )
        modules[f"{file.capitalize()}{start // per_module + 1}"] = (
            f"import {namespace}.Conformance\n"
            "/-! Recorded from the Rust contracts by `recorder/record.sh`. Do not edit. -/\n"
            f"namespace {namespace}.Recorded\n\n{body}\nend {namespace}.Recorded\n"
        )

target = proofs.joinpath(*namespace.split("."), "Recorded")
target.mkdir(exist_ok=True)
for old in target.glob("*.lean"):
    old.unlink()
for name, text in modules.items():
    (target / f"{name}.lean").write_text(text)
(target.parent / "Recorded.lean").write_text(
    "".join(f"import {namespace}.Recorded.{name}\n" for name in modules)
)
