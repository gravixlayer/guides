import { test } from "node:test";
import assert from "node:assert/strict";
import { LEGACY_APP, CLAIMS, verifyRecords, renderReport, enterClaim, type Anchors } from "./main.ts";

test("the fixture is a real no-API application — GUI or nothing", () => {
  assert.ok(LEGACY_APP.includes("tkinter"), "native desktop toolkit");
  assert.ok(!LEGACY_APP.includes("flask") && !LEGACY_APP.includes("http"), "no API surface whatsoever");
  assert.ok(LEGACY_APP.includes("records.jsonl"), "its own persistence — the backend truth");
  assert.ok(LEGACY_APP.includes('if not all(rec.values())'), "honest validation — empty submits rejected");
});

test("claims are realistic and non-trivial", () => {
  assert.equal(CLAIMS.length, 3);
  assert.ok(CLAIMS.every((c) => c.id.startsWith("CLM-") && c.provider.length > 5 && parseFloat(c.amount) > 100));
  const amounts = CLAIMS.map((c) => c.amount);
  assert.equal(new Set(amounts).size, 3, "distinct amounts — copy-paste contamination would show");
});

test("the fixture publishes honest anchors — the accessibility pattern", () => {
  assert.ok(LEGACY_APP.includes("report_geometry"), "self-reporting anchors");
  assert.ok(LEGACY_APP.includes("winfo_rootx"), "real screen coordinates after mapping");
  assert.ok(LEGACY_APP.includes("anchors.json"), "published where the agent can read them");
});

test("verifyRecords demands exact backend truth", () => {
  const good = [
    { "Claim ID": "CLM-1001", Provider: "MERIDIAN HEALTH", Amount: "1240.50" },
    { "Claim ID": "CLM-1002", Provider: "BLUEPORT CLINIC", Amount: "318.75" },
    { "Claim ID": "CLM-1003", Provider: "HARROW MEDICAL", Amount: "2915.00" },
  ];
  assert.equal(verifyRecords(good).exact, true);
  assert.equal(verifyRecords(good.slice(0, 2)).exact, false, "missing record fails");
  const wrong = good.map((r) => ({ ...r }));
  wrong[1] = { ...wrong[1], Amount: "318.76" };
  assert.equal(verifyRecords(wrong).exact, false, "one wrong cent fails — the precision matters");
});

test("enterClaim drives pixels only — no exec-plane state writes", async () => {
  const ops: string[] = [];
  const fakeDesktop = {
    screenshot: async () => null,
    leftClick: async (x: number, y: number) => { ops.push(`click:${x},${y}`); },
    write: async (t: string) => { ops.push(`type:${t}`); },
  };
  const anchors: Anchors = { claim_id: [454, 230], provider: [454, 310], amount: [454, 390], submit: [380, 454] };
  await enterClaim(fakeDesktop, anchors, CLAIMS[0]);
  const types = ops.filter((o) => o.startsWith("type:"));
  assert.deepEqual(types.map((t) => t.slice(5)), ["CLM-1001", "MERIDIAN HEALTH", "1240.50"]);
  assert.ok(ops.filter((o) => o.startsWith("click:")).length === 4, "three fields + submit");
});

test("renderReport declares exact verification", () => {
  const out = renderReport([
    { "Claim ID": "CLM-1001", Provider: "MERIDIAN HEALTH", Amount: "1240.50" },
    { "Claim ID": "CLM-1002", Provider: "BLUEPORT CLINIC", Amount: "318.75" },
    { "Claim ID": "CLM-1003", Provider: "HARROW MEDICAL", Amount: "2915.00" },
  ], 12.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("pixel interaction only"), out);
});
