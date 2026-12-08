import { test } from "node:test";
import assert from "node:assert/strict";
import { EHR_APP, PAYER_APP, CLINICAL, NPI, exportButtonActions, payerEntryActions, expectedAuth, verifyAuth, renderReport } from "./main.ts";

test("both applications are real desktop apps with no API surface", () => {
  for (const app of [EHR_APP, PAYER_APP]) {
    assert.ok(app.includes("tkinter"));
    assert.ok(!app.includes("flask") && !app.includes("http.server"));
  }
  assert.ok(EHR_APP.includes("Export referral summary"), "the EHR export affordance as a button");
  assert.ok(EHR_APP.includes('state="readonly"'), "clinical record is read-only");
});

test("the payer console really validates — rejection paths exist", () => {
  assert.ok(PAYER_APP.includes("all fields required"));
  assert.ok(PAYER_APP.includes("npi must be exactly 10 digits"));
  assert.ok(PAYER_APP.includes("diagnosis code format"));
});

test("the clinical facts pass validation honestly", () => {
  assert.ok(/^[A-Z]\d{2}\.\d$/.test(CLINICAL.diagnosis_code));
  assert.ok(/^\d{10}$/.test(NPI));
});

test("payerEntryActions is one complete submission batch", () => {
  const anchors: Record<string, [number, number]> = Object.fromEntries(
    ["patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi", "submit"].map((k) => [k, [10, 10]]),
  );
  const facts = { ...CLINICAL, npi: NPI };
  const actions = payerEntryActions(anchors, facts);
  assert.equal(actions.filter((a) => a.kind === "type").length, 5, "five fields typed");
  assert.equal(actions.at(-1)?.kind, "click", "ends on submit");
  const typed = actions.filter((a) => a.kind === "type").map((a) => a.key?.text);
  assert.deepEqual(typed, [CLINICAL.patient_id, CLINICAL.diagnosis_code, CLINICAL.procedure_code, CLINICAL.ordering_provider, NPI]);
});

test("the expected authorization is deterministic", () => {
  assert.ok(/^AUTH-[0-9A-F]{8}$/.test(expectedAuth()));
  assert.equal(expectedAuth(), expectedAuth());
});

test("verifyAuth demands the payer-log match", () => {
  const expected = expectedAuth();
  assert.equal(verifyAuth({ logged: expected, expected }).exact, true);
  assert.equal(verifyAuth({ logged: "", expected }).exact, false);
  assert.equal(verifyAuth({ logged: "AUTH-DEADBEEF", expected }).exact, false);
});

test("renderReport tells the transaction story", () => {
  const expected = expectedAuth();
  const out = renderReport({ logged: expected, expected }, 42.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes(expected), "the auth number is reported");
});
