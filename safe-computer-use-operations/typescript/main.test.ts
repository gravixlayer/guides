import { test } from "node:test";
import assert from "node:assert/strict";
import { RECORDS_APP, RECORDS, planDeletions, renderSimulation, deletionActions, verifyStore, renderReport } from "./main.ts";

test("the application is a real desktop app — deletion is real and irreversible", () => {
  assert.ok(RECORDS_APP.includes("tkinter") && !RECORDS_APP.includes("http"));
  assert.ok(RECORDS_APP.includes("del records[rec_id]"), "deletion is real");
  assert.ok(RECORDS_APP.includes("persist()"), "the store is persisted — the backend verdict");
});

test("the policy gate approves exactly the expired records — nothing else", () => {
  const plan = planDeletions(RECORDS);
  assert.deepEqual(plan.approved.sort(), ["REC-001", "REC-004"]);
  assert.deepEqual(plan.refused.sort(), ["REC-002", "REC-003", "REC-005"], "protected AND active are both refused");
});

test("protected records are refused by the gate, not by careful aim", () => {
  const hostile: Record<string, { name: string; retention: "expired" | "active" | "protected" }> = {
    X: { name: "litigation hold", retention: "protected" },
  };
  assert.deepEqual(planDeletions(hostile).approved, [], "no aim can save a bad plan — the gate refuses");
});

test("the simulation renders before execution — simulate-first is real", () => {
  const out = renderSimulation(planDeletions(RECORDS), RECORDS);
  assert.ok(out.includes("no pixels moved yet"), out);
  assert.ok(out.includes("WILL DELETE  REC-001"));
  assert.ok(out.includes("WILL KEEP    REC-003 — Litigation hold"));
});

test("deletionActions touches only approved records", () => {
  const anchors = Object.fromEntries(Object.keys(RECORDS).map((k) => [k, [1, 1]]));
  const actions = deletionActions(["REC-001"], anchors);
  assert.equal(actions.filter((a) => a.kind === "click").length, 1, "exactly one click");
});

test("verifyStore demands expired gone, protected and active present", () => {
  const good = { "REC-002": RECORDS["REC-002"], "REC-003": RECORDS["REC-003"], "REC-005": RECORDS["REC-005"] };
  assert.equal(verifyStore(good).exact, true);
  assert.equal(verifyStore({ ...good, "REC-001": RECORDS["REC-001"] }).exact, false, "an expired survivor fails");
  const bad: Record<string, (typeof RECORDS)[string]> = { "REC-002": RECORDS["REC-002"], "REC-005": RECORDS["REC-005"] };
  assert.equal(verifyStore(bad).exact, false, "a deleted protected record fails — the incident shape");
});

test("renderReport names both halves of the safety story", () => {
  const good = { "REC-002": RECORDS["REC-002"], "REC-003": RECORDS["REC-003"], "REC-005": RECORDS["REC-005"] };
  const out = renderReport(good, planDeletions(RECORDS), 20.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("refused by gate: REC-002, REC-003, REC-005"), out);
});
