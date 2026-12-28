"""Turns the recorder's output into Lean modules, several so that they check in parallel."""
import pathlib
import sys

source, target = map(pathlib.Path, sys.argv[1:3])
target.mkdir(exist_ok=True)
for old in target.glob("*.lean"):
    old.unlink()
MODULES = []
for file, kind, per_module in (("vault", "Recording", 2), ("breaker", "BreakerRecording", 2)):
    first, *others = (source / f"{file}.txt").read_text().split(",\n  { ")
    runs = [first, *("  { " + run for run in others)]
    for start in range(0, len(runs), per_module):
        name = f"{file.capitalize()}{start // per_module + 1}"
        body = "\n".join(
            f"def {file}{start + i} : {kind} :=\n{run}\n\n"
            f"example : {file}{start + i}.matches = true := by decide +kernel\n"
            for i, run in enumerate(runs[start : start + per_module])
        )
        (target / f"{name}.lean").write_text(
            "import Elastic.Conformance\n"
            "/-! Recorded from the Rust contracts by `recorder/record.sh`. Do not edit. -/\n"
            f"namespace Elastic.Recorded\n\n{body}\nend Elastic.Recorded\n"
        )
        MODULES.append(name)
(target.parent / "Recorded.lean").write_text(
    "".join(f"import Elastic.Recorded.{name}\n" for name in MODULES)
)
