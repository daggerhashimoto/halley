import assert from "node:assert/strict";
import { test } from "node:test";
import { afterOneYear, estimatedApy, hasEstimates, matchesStudy } from "../lib/apy.ts";
import { reference, zapTargets } from "../lib/model.ts";

test("All-Weather uses the Option 4 basket and senior means and junior median", () => {
  assert.ok(hasEstimates);
  assert.deepEqual(zapTargets.map(token => estimatedApy(token)), ["5.32%", "5.32%", "3.77%", "11.51%"]);
  assert.deepEqual(zapTargets.map(token => afterOneYear(token)), ["$1,053.20", "$1,053.20", "$1,037.70", "$1,115.10"]);
});

test("a different basket cannot inherit All-Weather estimates", () => {
  const assets = reference.assets;
  assert.ok(matchesStudy([...assets].reverse()));
  assert.ok(!matchesStudy(assets.slice(1)));
  assert.ok(!matchesStudy([assets[1], ...assets.slice(1)]));
  assert.ok(!matchesStudy([{ ...assets[0], targetBps: 6000 }, ...assets.slice(1)]));
});
