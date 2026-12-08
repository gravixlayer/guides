import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACKER_APP, INVOICER_APP, HOURS, invoiceEntryActions, expectedAmounts, expectedTotal, verifyInvoices, renderReport } from "./main.ts";

test("both applications are real desktop apps — no API surface", () => {
  for (const app of [TRACKER_APP, INVOICER_APP]) {
    assert.ok(app.includes("tkinter"));
    assert.ok(!app.includes("flask") && !app.includes("http.server"));
  }
  assert.ok(TRACKER_APP.includes("Export CSV"), "the tracker export affordance");
  assert.ok(INVOICER_APP.includes("rejected: all fields required"), "validation is real");
});

test("expected amounts are honest arithmetic — hours times rate per row", () => {
  assert.deepEqual(expectedAmounts(), [2250, 1200, 1125]); // 12.5×180, 8×150, 6.25×180
  assert.equal(expectedTotal(), 4575);
});

test("invoiceEntryActions types all four fields then saves", () => {
  const anchors = Object.fromEntries(["client", "consultant", "hours", "rate", "save"].map((k) => [k, [10, 10]]));
  const actions = invoiceEntryActions(anchors, HOURS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 4);
  const typed = actions.filter((a) => a.kind === "type").map((a) => a.key?.text);
  assert.deepEqual(typed, ["Meridian Bank", "A. Whitfield", "12.5", "180"]);
  assert.equal(actions.at(-2)?.kind, "click", "ends on save");
});

test("verifyInvoices demands exact amounts in order", () => {
  assert.equal(verifyInvoices([{ amount: 2250 }, { amount: 1200 }, { amount: 1125 }]).exact, true);
  assert.equal(verifyInvoices([{ amount: 2250 }, { amount: 1200 }]).exact, false, "a missing invoice fails");
  assert.equal(verifyInvoices([{ amount: 2250 }, { amount: 1200 }, { amount: 1126 }]).exact, false, "a wrong cent fails");
});

test("renderReport states the grand total", () => {
  const out = renderReport([{ amount: 2250 }, { amount: 1200 }, { amount: 1125 }], 30.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("$4575.00"), out);
});
