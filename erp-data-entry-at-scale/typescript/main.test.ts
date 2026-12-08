import { test } from "node:test";
import assert from "node:assert/strict";
import { ERP_APP, INVOICES, verifyBatch, renderReport } from "./main.ts";

test("the console validates like a real ERP — required, numeric-positive, duplicate", () => {
  assert.ok(ERP_APP.includes("all five fields required"));
  assert.ok(ERP_APP.includes("positive number"));
  assert.ok(ERP_APP.includes("duplicate invoice number"));
  assert.ok(ERP_APP.includes("tkinter") && !ERP_APP.includes("http"));
});

test("the batch is real volume with honest variety", () => {
  assert.equal(INVOICES.length, 12);
  const nos = INVOICES.map((i) => i.invoice_no);
  assert.equal(new Set(nos).size, 12, "no duplicate invoice numbers in the fixture — they would honestly reject");
  const amounts = new Set(INVOICES.map((i) => i.amount));
  assert.equal(amounts.size, 12, "distinct amounts — copy-paste contamination would show");
  assert.ok(INVOICES.every((i) => /^\d+\.\d{2}$/.test(i.amount)), "cents-exact formatting");
});

test("fixture data is ASCII-only — pixel typing is keyboard-bound", () => {
  for (const inv of INVOICES) {
    for (const v of Object.values(inv)) {
      assert.ok(/^[\x20-\x7E]*$/.test(v), `non-ASCII in ${v} would not survive pixel typing`);
    }
  }
});

test("verifyBatch demands every field of every line", () => {
  const good = INVOICES.map((i) => ({ ...i, amount: parseFloat(i.amount) }));
  assert.equal(verifyBatch(good).exact, true);
  const wrong = good.map((l) => ({ ...l }));
  wrong[5] = { ...wrong[5], amount: wrong[5].amount + 0.01 };
  assert.equal(verifyBatch(wrong).exact, false, "one wrong cent in one line fails the batch");
  assert.equal(verifyBatch(good.slice(0, 11)).exact, false);
});

test("renderReport measures throughput — scale is the point", () => {
  const good = INVOICES.map((i) => ({ ...i, amount: parseFloat(i.amount) }));
  const out = renderReport(good, 120.0, 140.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("10.0s per invoice"), "throughput measured and visible");
  assert.ok(out.includes("11049.10"), `batch total correct`);
});
