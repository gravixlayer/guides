import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE, EXPECTED, renderReport } from "./main.ts";

test("fixture carries the three compliance evidence surfaces", () => {
  assert.ok(CONSOLE.includes("/admin/users"), "user access surface");
  assert.ok(CONSOLE.includes("/admin/security"), "security config surface");
  assert.ok(CONSOLE.includes("/admin/audit"), "audit logging surface");
  assert.ok(CONSOLE.includes("login required"), "all surfaces gated");
});

test("fixture truth includes the finding that matters: one pending MFA", () => {
  assert.equal(EXPECTED.mfaPendingCount, 1);
  assert.equal(EXPECTED.users.filter((u) => u.mfa === "mfa-pending").length, 1);
  assert.equal(EXPECTED.users[2].email, "priya@example.com");
});

test("fixture truth covers six controls across two surfaces", () => {
  assert.equal(Object.keys(EXPECTED.controls).length, 6);
  assert.equal(EXPECTED.controls["mfa-required"], "enforced");
  assert.equal(EXPECTED.controls["log-retention"], "365 days");
});

test("renderReport declares exact-match evidence with findings", () => {
  const out = renderReport({
    users: EXPECTED.users as any,
    controls: { ...EXPECTED.controls },
    findings: ["priya@example.com: MFA enrollment pending"],
  }, 15.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("priya@example.com"));
  assert.ok(out.includes("mfa-required: enforced"));
});

test("renderReport fails on control drift — the audit-detectable change", () => {
  const drifted = { ...EXPECTED.controls, "log-retention": "30 days" };
  const out = renderReport({
    users: EXPECTED.users as any, controls: drifted, findings: [],
  }, 15.0);
  assert.ok(out.includes("MISMATCH"), "control drift must fail verification");
});
