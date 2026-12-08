import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PORTAL, APPLICATION, EXPECTED_QUOTES, EXPECTED_BEST, CARRIERS,
  renderReport, type MachineLike, type CmdResult,
} from "./main.ts";

test("fixture carries three structurally different carriers", () => {
  for (const carrier of ["meridian", "cascade", "heartland"]) {
    assert.ok(PORTAL.includes(carrier), `fixture must carry ${carrier}`);
  }
  // the realism that matters: different field names per carrier
  assert.ok(PORTAL.includes("applicant_name"), "meridian shape");
  assert.ok(PORTAL.includes("power_units"), "heartland shape");
  assert.ok(!CARRIERS.meridian.fields.includes("power_units"), "field names must differ");
  assert.ok(!CARRIERS.heartland.fields.includes("applicant_name"), "field names must differ");
});

test("fixture math is honest: meridian 54432, cascade 52380, heartland 60500", () => {
  // meridian: 42*1200=50400, +8% claims load = 54432
  assert.equal(EXPECTED_QUOTES.meridian, Math.round(42 * 1200 * 1.08));
  // cascade: 42*980 + 51*220 = 41160 + 11220 = 52380
  assert.equal(EXPECTED_QUOTES.cascade, 42 * 980 + 51 * 220);
  // heartland: 42*1450 - 8*50 = 60900 - 400 = 60500
  assert.equal(EXPECTED_QUOTES.heartland, 42 * 1450 - 8 * 50);
  assert.equal(EXPECTED_BEST, "cascade", "cascade is the cheapest — the run must pick it");
});

test("application mapping is positional and complete across all carriers", () => {
  for (const c of Object.keys(CARRIERS) as (keyof typeof CARRIERS)[]) {
    assert.equal(CARRIERS[c].fields.length, 8, `${carrierFields(c)} must map all eight application values`);
  }
  function carrierFields(c: keyof typeof CARRIERS) { return c; }
});

test("fixture implements bind gating — bind requires authentication", () => {
  assert.ok(PORTAL.includes("/bind"), "bind endpoint exists");
  assert.ok(PORTAL.includes("policy-number"), "bind confirmation carries the policy number");
  assert.ok(PORTAL.includes("login required"), "every consequential endpoint requires auth");
});

test("renderReport declares exact-match verdict with the spread", () => {
  const out = renderReport(
    { meridian: 54432, cascade: 52380, heartland: 60500 },
    "cascade",
    { policy: "CASCADE-POL-52380", premium: 52380 },
    41.2,
  );
  assert.ok(out.includes("EXACT MATCH"));
  assert.ok(out.includes("spread $8120"), "the carrier spread is the business value");
  assert.ok(out.includes("CASCADE-POL-52380"));
});

test("renderReport declares mismatch when binding the wrong carrier", () => {
  const out = renderReport(
    { meridian: 54432, cascade: 52380, heartland: 60500 },
    "cascade",
    { policy: "MERIDIAN-POL-54432", premium: 54432 },
    41.2,
  );
  assert.ok(out.includes("MISMATCH"), "wrong carrier or wrong premium must fail the run");
});
