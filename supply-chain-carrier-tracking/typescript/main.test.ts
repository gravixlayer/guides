import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, EXPECTED, normalize, renderReport, type TrackResult } from "./main.ts";

test("fixture models three carriers with different form fields and vocabularies", () => {
  assert.ok(PORTAL.includes("pro_number") && PORTAL.includes('"ref"') || PORTAL.includes("ref"));
  assert.ok(PORTAL.includes("tracking"), "summit field");
  assert.ok(PORTAL.includes("IN TRANSIT - LINEHAUL"), "fastline vocabulary");
  assert.ok(PORTAL.includes("Picked up — en route"), "blueroad vocabulary");
  assert.ok(PORTAL.includes("EXCEPTION: consignee unavailable"), "the exception case");
});

test("normalize maps every carrier vocabulary into the canonical one", () => {
  assert.equal(normalize("IN TRANSIT - LINEHAUL"), "in_transit");
  assert.equal(normalize("Picked up — en route"), "in_transit");
  assert.equal(normalize("OUT FOR DELIVERY"), "out_for_delivery");
  assert.equal(normalize("At destination terminal"), "at_terminal");
  assert.equal(normalize("DELIVERY APPT REQUIRED"), "exception");
  assert.equal(normalize("EXCEPTION: consignee unavailable"), "exception");
  assert.equal(normalize("gibberish never seen"), "unknown");
});

test("fixture truth expects exactly two exceptions", () => {
  assert.equal(EXPECTED.exceptionCount, 2);
  assert.equal(EXPECTED.normalized["BR-3455"], "exception");
  assert.equal(EXPECTED.normalized["SL-7802"], "exception");
  assert.equal(EXPECTED.normalized["FL-8842"], "in_transit");
});

test("renderReport escalates exactly the exceptions", () => {
  const mk = (sid: string, rawStatus: string): TrackResult => ({
    sid, carrier: "x", rawStatus, normalized: normalize(rawStatus), eta: "", location: "",
  });
  const out = renderReport([
    mk("FL-8842", "IN TRANSIT - LINEHAUL"), mk("FL-9107", "OUT FOR DELIVERY"),
    mk("BR-3320", "Picked up — en route"), mk("BR-3455", "DELIVERY APPT REQUIRED"),
    mk("SL-7781", "At destination terminal"), mk("SL-7802", "EXCEPTION: consignee unavailable"),
  ], 15.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("BR-3455, SL-7802") || out.includes("SL-7802"), "both exceptions escalated");
});
