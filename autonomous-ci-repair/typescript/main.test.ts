import { test } from "node:test";
import assert from "node:assert/strict";
import { CALC_SRC, TEST_SRC, REPAIRER, EXPECTED, renderReport } from "./main.ts";

test("the fixture bug is real: clamp boundaries inverted", () => {
  assert.ok(CALC_SRC.includes("if value < low:\n        return high"), "the inversion exists");
  assert.equal(TEST_SRC.split("def test_").length - 1, 5, "five tests");
});

test("the repair targets exactly the inversion — minimal fix", () => {
  assert.ok(REPAIRER.includes("return low\\n    if value > high"), "fix swaps low boundary");
  assert.ok(REPAIRER.includes("range(3)"), "bounded iterations");
  assert.ok(!REPAIRER.includes("while True"), "no unbounded retry");
});

test("verification requires red baseline — a green fixture proves nothing", () => {
  const out = renderReport(
    { iterations: 2, diagnosis: "boundary-inversion", fix_applied: true, final_green: true, test_count: 5 },
    false, 20.0);
  assert.ok(out.includes("fixture broken"), "green baseline must void the proof");
  assert.ok(out.includes("FAILED"));
});

test("renderReport declares verified repair", () => {
  const out = renderReport(
    { iterations: 2, diagnosis: "boundary-inversion", fix_applied: true, final_green: true, test_count: 5 },
    true, 20.0);
  assert.ok(out.includes("VERIFIED"), out);
  assert.ok(out.includes("5 tests green"));
});

test("truth constants are coherent", () => {
  assert.equal(EXPECTED.testCount, 5);
  assert.equal(EXPECTED.maxIterations, 3);
  assert.equal(EXPECTED.diagnosis, "boundary-inversion");
});
