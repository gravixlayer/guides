import { test } from "node:test";
import assert from "node:assert/strict";
import { LOS_APP, APPLICATIONS, dtiOf, decisionOf, applicationEntryActions, verifyPipeline, renderReport } from "./main.ts";

test("the LOS is a real desktop app — validation and underwriting computation", () => {
  assert.ok(LOS_APP.includes("tkinter") && !LOS_APP.includes("http"));
  assert.ok(LOS_APP.includes("rejected: all fields required"));
  assert.ok(LOS_APP.includes('"refer" if dti > 43.0 else "eligible"'), "the real 43% threshold");
});

test("DTI computation is honest — monthly debt over monthly income", () => {
  assert.equal(dtiOf(APPLICATIONS[0]), 30.0); // 2400 / 8000
  assert.equal(dtiOf(APPLICATIONS[1]), 54.83); // 2650 / 4833.33
  assert.equal(dtiOf(APPLICATIONS[2]), 43.0); // exactly the boundary
});

test("the 43% boundary is exact — 43.0 is eligible, anything above refers", () => {
  assert.equal(decisionOf(APPLICATIONS[0]), "eligible");
  assert.equal(decisionOf(APPLICATIONS[1]), "refer");
  assert.equal(decisionOf(APPLICATIONS[2]), "eligible", "43.0 exactly is NOT above 43 — boundary correctness");
});

test("applicationEntryActions enters five fields then submits", () => {
  const anchors = Object.fromEntries(["application_id", "borrower", "annual_income", "monthly_debt", "loan_amount", "submit"].map((k) => [k, [10, 10]]));
  const actions = applicationEntryActions(anchors, APPLICATIONS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 5);
  assert.equal(actions.at(-2)?.kind, "click");
});

test("verifyPipeline demands exact DTI and decision per record", () => {
  const good = APPLICATIONS.map((a) => ({ ...a, dti: dtiOf(a), decision: decisionOf(a) }));
  assert.equal(verifyPipeline(good as unknown as Array<Record<string, unknown>>).exact, true);
  const wrong = APPLICATIONS.map((a) => ({ ...a, dti: dtiOf(a), decision: decisionOf(a) }));
  wrong[2].decision = "refer";
  assert.equal(verifyPipeline(wrong as unknown as Array<Record<string, unknown>>).exact, false, "flipping the boundary decision fails");
  assert.equal(verifyPipeline(good.slice(0, 2) as unknown as Array<Record<string, unknown>>).exact, false);
});

test("renderReport shows the underwriting decisions", () => {
  const good = APPLICATIONS.map((a) => ({ ...a, dti: dtiOf(a), decision: decisionOf(a) })) as unknown as Array<Record<string, unknown>>;
  const out = renderReport(good, 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("43% qualified-mortgage rule"), out);
  assert.ok(out.includes("refer"), out);
});
