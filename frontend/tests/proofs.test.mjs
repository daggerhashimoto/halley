import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import report from "../verification/proofs.json" with { type: "json" };
import { proofGuideFor } from "../lib/proof-guide.ts";
import { allWeatherVault, omnichainYieldVault } from "../lib/vaults.ts";
import { collectProofs } from "../scripts/proofs.mjs";

const { entries, summary } = collectProofs();

test("the report matches the checked Lean inputs, counts and toolchain", () => {
  const { revision, axioms, ...checked } = report;
  assert.deepEqual(summary, checked);
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(axioms.every(a => ["propext", "Classical.choice", "Quot.sound"].includes(a)));
  assert.ok(Object.values(summary.replay).every(n => n > 0));
});

test("each viewer entry starts on the linked theorem and contains the complete declaration", () => {
  const files = new Map();
  for (const { file, line, name, code, doc } of entries) {
    if (!files.has(file)) {
      files.set(file, readFileSync(new URL("../../proofs/" + file, import.meta.url), "utf8").split("\n"));
    }
    const lines = files.get(file);
    const end = line - 1 + code.split("\n").length;
    assert.equal(lines.slice(line - 1, end).join("\n"), code, name);
    const namespace = lines.slice(0, line).findLast(s => s.startsWith("namespace ")).split(" ")[1];
    assert.equal(namespace + "." + code.match(/theorem ([^ :({]+)/)?.[1], name);
    assert.match(code, /:=|\n\s+\| /, name);
    assert.ok(!lines[end]?.trim() || /^\S/.test(lines[end]), name);
    if (doc) assert.doesNotMatch(doc, /\/-|-\/|theorem \w+ :/);
  }
  assert.equal(new Set(entries.map(entry => entry.name)).size, report.theorems);
});

test("all proof guide links resolve to unique theorem names in the archive", () => {
  const names = new Set(entries.map(entry => entry.name));
  for (const group of Object.values(proofGuideFor(allWeatherVault))) {
    assert.ok(group.length);
    for (const { question, proofs } of group) {
      assert.ok(proofs.length, question);
      assert.equal(new Set(proofs).size, proofs.length, question);
      for (const name of proofs) assert.ok(names.has(name), name);
    }
  }
});

test("Omnichain diagrams and their guide share tickers while keeping the checked theorem references", () => {
  const guide = Object.values(proofGuideFor(omnichainYieldVault)).flat();
  const original = Object.values(proofGuideFor(allWeatherVault)).flat();
  assert.deepEqual(guide.map(q => q.proofs), original.map(q => q.proofs));
  const copy = guide.map(q => [q.question, q.title, q.answer, q.limit].join(" ")).join(" ");
  for (const token of Object.values(omnichainYieldVault.tokens)) assert.ok(copy.includes(token));
  assert.doesNotMatch(copy, /\b(eUSD|weUSD|sUSD|xBASKET)\b/);
  assert.match(copy, /syUSD can earn 75%/);
});
