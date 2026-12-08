import { test } from "node:test";
import assert from "node:assert/strict";
import { AUT_APP, TEST_CASES, verifySuite, renderReport } from "./main.ts";

test("the application under test has real behavior — arithmetic, error state, clear", () => {
  assert.ok(AUT_APP.includes("tkinter") && !AUT_APP.includes("http"), "native desktop, no API");
  assert.ok(AUT_APP.includes('"error"'), "divide-by-zero produces an error state, not a number");
  assert.ok(AUT_APP.includes("press_clear"), "clear semantics exist");
  assert.ok(AUT_APP.includes("results.jsonl"), "the application keeps its own results log — backend truth");
});

test("test cases are intent-driven — keys and expectations, nothing else", () => {
  assert.equal(TEST_CASES.length, 5);
  for (const c of TEST_CASES) {
    assert.ok(c.keys.length >= 3, `${c.name}: a real interaction sequence`);
    assert.ok(c.expect.length > 0);
  }
});

test("expected answers are arithmetically correct — the fixture truth is honest", () => {
  assert.equal(TEST_CASES.find((c) => c.name === "addition")?.expect, "12"); // 7+5
  assert.equal(TEST_CASES.find((c) => c.name === "multiplication")?.expect, "48"); // 6*8
  assert.equal(TEST_CASES.find((c) => c.name === "subtraction")?.expect, "5"); // 9-4
  assert.equal(TEST_CASES.find((c) => c.name === "divide by zero shows error, not a number")?.expect, "error");
  assert.equal(TEST_CASES.at(-1)?.expect, "4"); // 2+2 after double clear
});

test("the clear-semantics case genuinely tests state reset", () => {
  const clearCase = TEST_CASES.at(-1);
  assert.ok(clearCase?.name.includes("clear"));
  // two C presses — if clear failed to reset, a stray accumulator would corrupt 2+2
  assert.deepEqual(clearCase?.keys.slice(0, 2), ["C", "C"]);
});

test("verifySuite demands every case exact", () => {
  assert.equal(verifySuite(["12", "48", "5", "error", "4"]).exact, true);
  assert.equal(verifySuite(["12", "48", "5", "error", "3"]).exact, false, "wrong arithmetic fails");
  assert.equal(verifySuite(["12", "48", "5", "error"]).exact, false, "missing verdict fails");
  assert.equal(verifySuite(["12", "48", "5", "5", "4"]).exact, false, "a number instead of error fails — error behavior is behavior");
});

test("renderReport names every case with its verdict", () => {
  const out = renderReport(["12", "48", "5", "error", "4"], 30.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("divide by zero"), out);
  assert.ok(out.includes("pass"), out);
});
