import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE, QUERIES, EXPECTED, BRAND, renderReport } from "./main.ts";

test("fixture is honestly JS-gated: shell carries no answer data", () => {
  assert.ok(ENGINE.includes("fetch('/answer-data"), "answers must arrive via JS-triggered fetch");
  // the answer text must NOT be embedded in the shell — curl sees nothing
  assert.ok(!ENGINE.includes("const data = %s"), "no embedded answer payloads in the shell");
});

test("fixture models three production-shaped queries with citations", () => {
  assert.equal(QUERIES.length, 3);
  assert.ok(ENGINE.includes("northbeam-cloud.example"), "synthetic brands present");
  assert.ok(ENGINE.includes("citations"), "citation structure exists");
});

test("fixture truth is consistent: brand in exactly 2 of 3 answers", () => {
  assert.equal(EXPECTED.brandMentions, 2);
  assert.deepEqual(EXPECTED.citationsPerQuery, [3, 3, 2]);
  assert.ok(Math.abs(EXPECTED.shareOfVoice - 2 / 3) < 1e-9);
});

test("renderReport declares exact-match share of voice", () => {
  const out = renderReport([
    { query: "q1", answerText: "a", citations: ["x", "y", BRAND], brandCited: true },
    { query: "q2", answerText: "a", citations: ["x", BRAND, "z"], brandCited: true },
    { query: "q3", answerText: "a", citations: ["h", "n"], brandCited: false },
  ], 31.0);
  assert.ok(out.includes("EXACT MATCH"));
  assert.ok(out.includes("66.7%"), "share of voice rendered as a percentage");
  assert.ok(out.includes("2/3"));
});

test("renderReport fails honestly on citation-count mismatch", () => {
  const out = renderReport([
    { query: "q1", answerText: "a", citations: [BRAND], brandCited: true },
    { query: "q2", answerText: "a", citations: [BRAND], brandCited: true },
    { query: "q3", answerText: "a", citations: [], brandCited: false },
  ], 31.0);
  assert.ok(out.includes("MISMATCH"));
});
