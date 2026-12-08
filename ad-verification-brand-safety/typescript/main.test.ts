import { test } from "node:test";
import assert from "node:assert/strict";
import { PUBLISHER, EXPECTED, BRAND, renderReport } from "./main.ts";

test("fixture implements production-documented evasion: clean shell for bots", () => {
  assert.ok(PUBLISHER.includes("curl") && PUBLISHER.includes("python"), "bot user-agents detected");
  assert.ok(PUBLISHER.includes("adserving"), "real content arrives via JS-triggered fetch");
  assert.ok(!PUBLISHER.includes("const data = %s"), "no embedded ad payloads in the shell");
});

test("fixture truth: 3 ads, brand twice, one violation", () => {
  assert.equal(EXPECTED.totalAds, 3);
  assert.equal(EXPECTED.brandPlacements, 2);
  assert.equal(EXPECTED.brandViolations, 1);
  assert.equal(EXPECTED.violatingAdId, "ad-3");
});

test("fixture carries the violating adjacency structure", () => {
  assert.ok(PUBLISHER.includes("violating-content"), "violation surface exists");
  assert.ok(PUBLISHER.includes("northbeam-cloud.example"), "brand present");
});

test("renderReport declares exact-match verification with evasion control", () => {
  const out = renderReport({
    placements: [
      { adId: "ad-1", advertiser: BRAND, adjacent: "editorial" },
      { adId: "ad-2", advertiser: "quickloan-24-7.example", adjacent: "editorial" },
      { adId: "ad-3", advertiser: BRAND, adjacent: "violating-content" },
    ],
    brandPlacements: 2,
    violations: [{ adId: "ad-3", advertiser: BRAND, adjacent: "violating-content" }],
  }, true, 12.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("evasion reproduced"));
  assert.ok(out.includes("ad-3"));
});

test("renderReport fails if the control saw the ads — verification is meaningless without evasion", () => {
  const out = renderReport({
    placements: [
      { adId: "ad-1", advertiser: BRAND, adjacent: "editorial" },
      { adId: "ad-2", advertiser: "quickloan-24-7.example", adjacent: "editorial" },
      { adId: "ad-3", advertiser: BRAND, adjacent: "violating-content" },
    ],
    brandPlacements: 2,
    violations: [{ adId: "ad-3", advertiser: BRAND, adjacent: "violating-content" }],
  }, false, 12.0);
  assert.ok(out.includes("MISMATCH"), "a broken evasion control must fail the run");
});
