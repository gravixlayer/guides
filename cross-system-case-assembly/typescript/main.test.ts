import { test } from "node:test";
import assert from "node:assert/strict";
import { SYSTEM_A_APP, SYSTEM_B_APP, CASE_TRUTH, exportButtonActions, assembleCaseFile, verifyAssembly, renderReport } from "./main.ts";

test("both systems are real desktop applications with native export affordances", () => {
  for (const app of [SYSTEM_A_APP, SYSTEM_B_APP]) {
    assert.ok(app.includes("tkinter"), "native desktop toolkit");
    assert.ok(!app.includes("http.server") && !app.includes("flask"), "no API surface");
    assert.ok(app.includes("Export record"), "the export affordance exists as a button");
    assert.ok(app.includes('state="readonly"'), "system-of-record fields are read-only");
  }
});

test("the two systems hold disjoint slices — assembly is necessary", () => {
  assert.ok(SYSTEM_A_APP.includes("insured") && !SYSTEM_A_APP.includes("claim_id"));
  assert.ok(SYSTEM_B_APP.includes("claim_id") && !SYSTEM_B_APP.includes("insured"));
});

test("exportButtonActions is a single honest click at the measured coordinates", () => {
  const actions = exportButtonActions([100, 24]);
  assert.equal(actions[0].kind, "click");
  assert.deepEqual([actions[0].x, actions[0].y], [100, 24], "the export button click");
  assert.ok(actions.some((a) => a.kind === "wait"), "the export needs a beat to write");
});

test("verifyAssembly demands every fact exact — one wrong character fails", () => {
  assert.equal(verifyAssembly({ ...CASE_TRUTH }).exact, true);
  assert.equal(verifyAssembly({ ...CASE_TRUTH, loss_amount: "184250.01" }).exact, false, "one wrong cent fails");
  const missing: Record<string, string> = { ...CASE_TRUTH };
  delete missing.status;
  assert.equal(verifyAssembly(missing).exact, false);
});

test("assembleCaseFile presents the human-decision view", () => {
  const out = assembleCaseFile({ ...CASE_TRUTH });
  assert.ok(out.includes("Harrow Manufacturing LLC") && out.includes("POL-88412-HM"));
  assert.ok(out.includes("184250.00") && out.includes("under review"));
});

test("renderReport declares exactness", () => {
  const out = renderReport({ ...CASE_TRUTH }, 30.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("never integrated"), out);
});
