// Build a lazy, same-origin source viewer from the very files checked by Lean.
// Only --verify runs Lean or writes the small, versioned verification report.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = fileURLToPath(new URL("../../proofs/", import.meta.url));
const report = new URL("../verification/proofs.json", import.meta.url);
const archive = new URL("../public/lean-proofs.json", import.meta.url);
const read = file => readFileSync(join(root, file), "utf8");

// Only include the docstring attached to the declaration, never a file or section heading.
function documentation(lines, line) {
  if (!lines[line - 1]?.endsWith("-/")) return;
  let start = line - 1;
  while (start > 0 && !lines[start].startsWith("/-") && !lines[start - 1].endsWith("-/")) start--;
  if (!lines[start].startsWith("/--")) return;
  return lines.slice(start, line).join(" ").slice(3, -2).trim()
    .replace(/\*\*|`/g, "").replace(/\s+/g, " ");
}

export function collectProofs() {
  const digest = createHash("sha256");
  const entries = [];
  const replay = { vault: 0, prices: 0, pool: 0 };
  const inputs = ["lean-toolchain", "lakefile.toml", "lake-manifest.json", "check.sh", "Elastic.lean",
    ...readdirSync(join(root, "Elastic"), { recursive: true }).filter(f => f.endsWith(".lean"))
      .map(f => "Elastic/" + f.replaceAll("\\", "/")).sort()];
  for (const file of inputs) {
    const source = read(file);
    digest.update(file + "\0" + source + "\0");
    if (!file.endsWith(".lean")) continue;
    // The recorder emits one tuple per step, separately from launch fixtures.
    const type = file.match(/\/Recorded\/(Vault|Breaker|Tranche)\d+\.lean$/)?.[1];
    if (type) {
      const category = { Vault: "vault", Breaker: "prices", Tranche: "pool" }[type];
      const index = file.slice(0, file.lastIndexOf("/")) + ".lean";
      const imported = path => "import " + path.slice(0, -5).replaceAll("/", ".");
      const recordings = [...source.matchAll(/^def (\w+) : /gm)];
      const steps = source.match(/^    \(/gm)?.length;
      if (!steps || !recordings.length || !read("Elastic.lean").split("\n").includes(imported(index)) ||
        !read(index).split("\n").includes(imported(file)) ||
        !recordings.every(([, name]) => source.includes("example : " + name + ".matches = true := by decide +kernel"))) {
        throw Error("Unable to confirm recorded checks in " + file);
      }
      replay[category] += steps;
      continue;
    }
    // Mirror check.sh's names. A declaration ends at the next top-level line.
    const lines = source.split("\n");
    let namespace;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith("namespace ")) namespace = lines[i].split(" ")[1];
      const name = lines[i].match(/^(?:@\[[^\]]*\] )?theorem ([^ :({]+)/)?.[1];
      if (!name) continue;
      let end = i + 1;
      while (end < lines.length && !/^\S/.test(lines[end])) end++;
      const code = lines.slice(i, end).join("\n").trimEnd();
      entries.push({ name: namespace + "." + name, file, line: i + 1, code, doc: documentation(lines, i) });
    }
  }
  if (new Set(entries.map(e => e.name)).size !== entries.length) throw Error("Duplicate Lean theorem name");
  return { entries, summary: { lean: read("lean-toolchain").trim().split(":v")[1],
    theorems: entries.length, replay, digest: digest.digest("hex") } };
}

function verify() {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  if (git("status", "--porcelain", "--", ".")) throw Error("Commit the proof sources before pinning their GitHub links.");
  const revision = git("log", "-1", "--format=%H", "--", ".");
  const output = execFileSync("./check.sh", { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const checked = output.match(/^OK: (\d+) theorems checked; axioms used: (.*)$/m);
  const { summary } = collectProofs();
  if (!checked || Number(checked[1]) !== summary.theorems || git("status", "--porcelain", "--", ".") ||
    revision !== git("log", "-1", "--format=%H", "--", ".")) {
    throw Error("The source index does not match the Lean check.");
  }
  writeFileSync(report, JSON.stringify({ revision, ...summary, axioms: checked[2].trim().split(/\s+/) }, null, 2) + "\n");
  console.log(checked[0]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--verify")) verify();
  const { entries, summary } = collectProofs();
  const { revision, axioms, ...checked } = JSON.parse(readFileSync(report, "utf8"));
  if (!isDeepStrictEqual(checked, summary)) {
    throw Error("Proof sources changed. Run pnpm check:proofs to refresh the verified report.");
  }
  writeFileSync(archive, JSON.stringify({ digest: summary.digest, entries }));
}
