import { test } from "node:test";
import assert from "node:assert/strict";
import { WEB, EXPECTED, classify, renderReport, type SiteFingerprint } from "./main.ts";

test("fixture models twelve structurally varied sites", () => {
  for (const host of ["alpha-logistics.example", "hotel-energy.example", "lima-realestate.example"]) {
    assert.ok(WEB.includes(host), `fixture must carry ${host}`);
  }
  assert.ok(WEB.includes("/site/"), "browser-compatible site routing exists");
  assert.ok(WEB.includes("meta name='generator'"), "generator fingerprint present");
});

test("fixture truth is consistent with the synthetic market", () => {
  // react: alpha, charlie, foxtrot, kilo = 4; php-legacy: delta, echo, golf, juliet = 4
  // jquery: bravo, echo(overlap), india, lima = 4 — overlap is honest, echo runs both
  assert.equal(EXPECTED.totalSites, 12);
  assert.equal(EXPECTED.segments.react, 4);
  assert.equal(EXPECTED.segments["php-legacy"], 4);
  assert.equal(EXPECTED.segments.jquery, 4);
  assert.equal(EXPECTED.segments.static, 1);
});

test("classify correlates generator and script signals correctly", () => {
  assert.deepEqual(classify("Nextcloud Pages", ["/static/react-app.js"]), ["react"]);
  assert.deepEqual(classify("DrupalPress", ["/static/drupal.js"]), ["php-legacy"]);
  assert.deepEqual(classify("DrupalPress", ["/static/drupal.js", "/static/jquery.min.js"]), ["php-legacy", "jquery"]);
  assert.deepEqual(classify("StaticGen", []), ["static"]);
  assert.deepEqual(classify("Shoptimizer", ["/static/jquery.min.js"]), ["jquery"]);
});

test("renderReport declares exact-match market segmentation", () => {
  const mk = (stack: string[]): SiteFingerprint => ({ host: "x", generator: "", scriptSrcs: [], cta: "", stack });
  const sites = [
    ...Array(4).fill(null).map(() => mk(["react"])),
    ...Array(3).fill(null).map(() => mk(["php-legacy"])),
    mk(["php-legacy", "jquery"]),
    ...Array(3).fill(null).map(() => mk(["jquery"])),
    mk(["static"]),
  ];
  const out = renderReport(sites, 21.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("react 4"));
  assert.ok(out.includes("static 1"));
});

test("renderReport fails honestly on wrong segment counts", () => {
  const mk = (stack: string[]): SiteFingerprint => ({ host: "x", generator: "", scriptSrcs: [], cta: "", stack });
  const sites = Array(12).fill(null).map(() => mk(["react"]));
  assert.ok(renderReport(sites, 21.0).includes("MISMATCH"));
});
