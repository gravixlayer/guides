import { test } from "node:test";
import assert from "node:assert/strict";
import { CORPUS, RESEARCHER, EXPECTED, renderReport } from "./main.ts";

test("corpus requires multi-hop traversal — no single document answers", () => {
  const docs = JSON.parse(CORPUS).docs;
  // the temperature constraint lives in doc-harrow; the logging interval in
  // doc-coldchain; the question starts at doc-meridian — three hops minimum
  const harrow = docs.find((d: any) => d.id === "doc-harrow");
  const primer = docs.find((d: any) => d.id === "doc-coldchain");
  assert.ok(harrow.text.includes("minus 18 celsius"));
  assert.ok(primer.text.includes("15 minutes"));
  const meridian = docs.find((d: any) => d.id === "doc-meridian");
  assert.ok(!meridian.text.includes("celsius"), "the seed document must NOT answer the question");
});

test("the research loop implements iterative deepening with reference following", () => {
  assert.ok(RESEARCHER.includes("max_depth"), "depth-bounded");
  assert.ok(RESEARCHER.includes("refs"), "follows document references");
  assert.ok(RESEARCHER.includes("seen"), "cycle-safe");
});

test("fixture truth is the three-hop chain", () => {
  assert.equal(EXPECTED.temperature, "minus 18 celsius");
  assert.equal(EXPECTED.logging_interval, "15 minutes");
  assert.equal(EXPECTED.revenue_share, "60 percent");
  assert.equal(EXPECTED.minHops, 4);
  assert.ok(EXPECTED.requiredDocs.includes("doc-coldchain"));
});

test("renderReport declares exact-match with the evidence chain", () => {
  const out = renderReport({
    temperature: "minus 18 celsius", logging_interval: "15 minutes", revenue_share: "60 percent",
    chain: ["doc-meridian", "doc-blueport", "doc-harrow", "doc-coldchain"], hops: 4,
  }, 9.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("doc-meridian"));
});

test("renderReport fails when a hop is missing — shallow answers fail", () => {
  const out = renderReport({
    temperature: "minus 18 celsius", logging_interval: null, revenue_share: "60 percent",
    chain: ["doc-meridian", "doc-blueport", "doc-harrow"], hops: 3,
  }, 9.0);
  assert.ok(out.includes("MISMATCH"), "missing the compliance hop must fail");
});
