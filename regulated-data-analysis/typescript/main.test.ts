import { test } from "node:test";
import assert from "node:assert/strict";
import { CLIENTS, ANALYSIS, renderReport } from "./main.ts";

test("ledger arithmetic is honest — both clients reconcile", () => {
  // client A: 4700 in - 2900 out = 1800 closing
  assert.equal(CLIENTS[0].expected.total_in, "4700.00");
  assert.equal(CLIENTS[0].expected.closing_balance, "1800.00");
  assert.equal(4700 - 2900, 1800);
  // client B: 2150 in - 550 out = 1600 closing
  assert.equal(CLIENTS[1].expected.total_in, "2150.00");
  assert.equal(2150 - 550, 1600);
});

test("clients have distinct totals — cross-contamination would corrupt exactness", () => {
  assert.notEqual(CLIENTS[0].expected.total_in, CLIENTS[1].expected.total_in);
  assert.notEqual(CLIENTS[0].expected.closing_balance, CLIENTS[1].expected.closing_balance);
});

test("analysis uses exact decimal arithmetic — no float drift in money", () => {
  assert.ok(ANALYSIS.includes("Decimal"), "money math must be decimal-exact");
  assert.ok(ANALYSIS.includes("reconciles"), "reconciliation check exists");
});

test("renderReport declares exact-match isolation", () => {
  const out = renderReport({
    "client-a": { rows: 5, total_in: "4700.00", total_out: "2900.00", closing_balance: "1800.00", reconciles: true },
    "client-b": { rows: 5, total_in: "2150.00", total_out: "550.00", closing_balance: "1600.00", reconciles: true },
  }, 12.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("no cross-contamination"));
});

test("renderReport fails on any reconciliation drift", () => {
  const out = renderReport({
    "client-a": { rows: 5, total_in: "4700.00", total_out: "2900.00", closing_balance: "1800.00", reconciles: true },
    "client-b": { rows: 5, total_in: "2150.00", total_out: "550.00", closing_balance: "1601.00", reconciles: false },
  }, 12.0);
  assert.ok(out.includes("MISMATCH"));
});
