import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLES, APPS, renderReport } from "./main.ts";

test("fixture models the honest twist: delete vs disable end states", () => {
  assert.ok(CONSOLES.includes("Disable account"), "legacyhr disables");
  assert.ok(CONSOLES.includes("Delete user"), "others delete");
  assert.equal(APPS.find((a) => a.id === "legacyhr")?.endState, "disabled");
  assert.equal(APPS.find((a) => a.id === "teamchat")?.endState, "deleted");
});

test("deprovision action is a real form — the fixture is honestly operable", () => {
  assert.ok(CONSOLES.includes("form method='POST' action='/%s/deprovision'"), "button inside a posting form");
});

test("verification surface is denied-access, not list-absence", () => {
  assert.ok(CONSOLES.includes("employee-login"), "employee login endpoint exists");
  assert.ok(CONSOLES.includes("granted") && CONSOLES.includes("denied"), "binary access truth");
});

test("renderReport declares verified revocation", () => {
  const out = renderReport(
    { teamchat: "deleted", crmplus: "deleted", legacyhr: "disabled" },
    { teamchat: true, crmplus: true, legacyhr: true },
    { teamchat: false, crmplus: false, legacyhr: false },
    30.0,
  );
  assert.ok(out.includes("VERIFIED"), out);
  assert.ok(out.includes("denied in all three"));
});

test("renderReport fails loudly when access survives anywhere", () => {
  const out = renderReport(
    { teamchat: "deleted", crmplus: "deleted", legacyhr: "disabled" },
    { teamchat: true, crmplus: true, legacyhr: true },
    { teamchat: false, crmplus: true, legacyhr: false },
    30.0,
  );
  assert.ok(out.includes("STILL GRANTED"), "surviving access must fail the run");
  assert.ok(out.includes("FAILED"));
});
