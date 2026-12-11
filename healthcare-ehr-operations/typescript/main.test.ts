import { test } from "node:test";
import assert from "node:assert/strict";
import { EHR_APP, PATIENT, ORDERS, orderEntryActions, verifySafety, renderReport } from "./main.ts";

test("the EHR is a real desktop app — the contraindication gate exists", () => {
  assert.ok(EHR_APP.includes("tkinter") && !EHR_APP.includes("http"));
  assert.ok(EHR_APP.includes("CONTRA"), "the contraindication map exists");
  assert.ok(EHR_APP.includes("CONTRAINDICATED"), "refusal path real");
  assert.ok(EHR_APP.includes("Clear form"), "the operator clear control exists — real EHR workflow");
  assert.ok(EHR_APP.includes("refusals.jsonl"), "refusals are logged — safety audit trail");
});

test("the fixture orders exercise both halves — safe and contraindicated per allergy", () => {
  assert.equal(ORDERS.filter((o) => o.expect === "ordered").length, 2);
  assert.equal(ORDERS.filter((o) => o.expect === "refused").length, 2);
  // amoxicillin covers penicillin, sulfamethoxazole covers sulfa — both allergies tested
  const refused = ORDERS.filter((o) => o.expect === "refused").map((o) => o.medication);
  assert.ok(refused.includes("amoxicillin") && refused.includes("sulfamethoxazole"));
});

test("the contraindication map is clinically honest — families, not just exact names", () => {
  assert.ok(EHR_APP.includes('"penicillin": ["amoxicillin", "ampicillin", "penicillin"]'), "penicillin family correct");
});

test("orderEntryActions clears first, enters four fields, then signs", () => {
  const anchors = Object.fromEntries(["medication", "dose_mg", "frequency", "prescriber", "sign", "clear"].map((k) => [k, [10, 10]]));
  const actions = orderEntryActions(anchors, ORDERS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 4);
  assert.equal(actions[0].kind, "click", "first move is the clear — refused orders leave fields populated");
  assert.equal(actions.at(-2)?.kind, "click", "ends on sign");
});

test("verifySafety demands both halves exact — chart and refusals", () => {
  const goodOrders = [
    { medication: "lisinopril", dose_mg: "10" },
    { medication: "metformin", dose_mg: "850" },
  ] as Array<Record<string, string>>;
  const goodRefusals = [
    { medication: "amoxicillin", reason: "penicillin allergy" },
    { medication: "sulfamethoxazole", reason: "sulfa allergy" },
  ] as Array<Record<string, string>>;
  assert.equal(verifySafety(goodOrders, goodRefusals).exact, true);
  assert.equal(verifySafety([...goodOrders, { medication: "amoxicillin", dose_mg: "500" }], goodRefusals).exact, false, "a contraindicated med in the chart is the incident shape — must fail");
  assert.equal(verifySafety(goodOrders, []).exact, false, "missing refusals fail — the gate didn't fire");
});

test("renderReport tells the clinical safety story", () => {
  const out = renderReport(
    [{ medication: "lisinopril", dose_mg: "10" }, { medication: "metformin", dose_mg: "850" }] as Array<Record<string, string>>,
    [{ medication: "amoxicillin", reason: "penicillin allergy" }, { medication: "sulfamethoxazole", reason: "sulfa allergy" }] as Array<Record<string, string>>,
    40.0,
  );
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("penicillin"), out);
  assert.ok(out.includes("refused"), out);
});
