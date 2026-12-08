import { test } from "node:test";
import assert from "node:assert/strict";
import { ERP_APP, INVOICES, invoiceActions, verifyBatch, renderReport } from "./main.ts";

test("the console validates like a real ERP — required, numeric-positive, duplicate", () => {
  assert.ok(ERP_APP.includes("all five fields required"));
  assert.ok(ERP_APP.includes("positive number"));
  assert.ok(ERP_APP.includes("duplicate invoice number"));
  assert.ok(ERP_APP.includes("tkinter") && !ERP_APP.includes("http"));
});

test("the batch is real volume with honest variety", () => {
  assert.equal(INVOICES.length, 12);
  const nos = INVOICES.map((i) => i.invoice_no);
  assert.equal(new Set(nos).size, 12, "no duplicate invoice numbers — they would honestly reject");
  assert.equal(new Set(INVOICES.map((i) => i.amount)).size, 12, "distinct amounts");
  assert.ok(INVOICES.every((i) => /^\d+\.\d{2}$/.test(i.amount)), "cents-exact formatting");
});

test("fixture data is ASCII-only — pixel typing is keyboard-bound", () => {
  for (const inv of INVOICES) {
    for (const v of Object.values(inv)) {
      assert.ok(/^[\x20-\x7E]*$/.test(v), `non-ASCII in ${v} would not survive pixel typing`);
    }
  }
});

test("invoiceActions emits the complete entry as one ordered batch", () => {
  const anchors: Record<string, [number, number]> = {
    vendor: [100, 100], invoice_no: [100, 150], invoice_date: [100, 200],
    amount: [100, 250], cost_center: [100, 300], post: [100, 400],
  };
  const actions = invoiceActions(anchors, INVOICES[0]);
  // five fields × (click, wait, type, wait) + post click = 21 actions, exact order
  assert.equal(actions.length, 21);
  assert.equal(actions.filter((a) => a.kind === "click").length, 6, "five fields + post");
  assert.equal(actions.filter((a) => a.kind === "type").length, 5);
  assert.equal(actions.at(-1)?.kind, "click", "the batch ends on the post click");
  // the typed values are exactly the invoice, in field order
  const typed = actions.filter((a) => a.kind === "type").map((a) => a.key?.text);
  assert.deepEqual(typed, [
    INVOICES[0].vendor, INVOICES[0].invoice_no, INVOICES[0].invoice_date,
    INVOICES[0].amount, INVOICES[0].cost_center,
  ]);
  // every click carries the field's anchor coordinates — focus lands where intended
  const clicks = actions.filter((a) => a.kind === "click");
  assert.deepEqual([clicks[0].x, clicks[0].y], anchors.vendor);
  assert.deepEqual([clicks[4].x, clicks[4].y], anchors.cost_center);
});

test("every batch is non-empty and atomic-shaped — no partial entries", () => {
  for (const inv of INVOICES) {
    const anchors: Record<string, [number, number]> = {
      vendor: [1, 1], invoice_no: [1, 1], invoice_date: [1, 1], amount: [1, 1], cost_center: [1, 1], post: [1, 1],
    };
    const actions = invoiceActions(anchors, inv);
    assert.equal(actions.length, 21, `${inv.invoice_no}: complete batch`);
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
  assert.ok(out.includes("11049.10"), "batch total correct");
});
