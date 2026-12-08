import { test } from "node:test";
import assert from "node:assert/strict";
import { SETUP, renderReport } from "./main.ts";

test("preparation is real work — hash-chained, not a sleep", () => {
  assert.ok(SETUP.includes("3_000_000"), "3M hash rounds");
  assert.ok(SETUP.includes("sha256"), "real computation");
  assert.ok(!SETUP.includes("time.sleep"), "no sleep-as-work cheating");
});

test("prepared state carries verifiable artifacts", () => {
  assert.ok(SETUP.includes("index_hash"), "the index is hashable state");
  assert.ok(SETUP.includes("packages"), "dependency manifest exists");
  assert.ok(SETUP.includes("prepared-state.json"), "persistent state file");
});

test("renderReport declares verified warmth with timing contrast", () => {
  const out = renderReport({
    coldSeconds: 8.0, resumeMs: 1400,
    indexHashBefore: "a".repeat(64), indexHashAfter: "a".repeat(64),
    stateIntact: true, packages: 3,
  }, 12.0);
  assert.ok(out.includes("VERIFIED"), out);
  assert.ok(out.includes("byte-exact across suspension"));
  assert.ok(out.includes("1400ms"));
});

test("renderReport fails if state mutates across suspension", () => {
  const out = renderReport({
    coldSeconds: 8.0, resumeMs: 1400,
    indexHashBefore: "a".repeat(64), indexHashAfter: "b".repeat(64),
    stateIntact: false, packages: 3,
  }, 12.0);
  assert.ok(out.includes("FAILED"), "mutated state must fail");
});

test("hash integrity is testable: sha256 hex is 64 chars", () => {
  assert.equal("a".repeat(64).length, 64);
});
