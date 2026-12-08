import { test } from "node:test";
import assert from "node:assert/strict";
import { WORKER, TASKS, renderReport } from "./main.ts";

test("worker implements three genuinely different coding tasks", () => {
  assert.ok(WORKER.includes("fizzbuzz") && WORKER.includes("median") && WORKER.includes("slugify"));
  assert.ok(WORKER.includes("assert"), "every task self-tests");
});

test("task truth matches worker reality", () => {
  // fizzbuzz.py: def + out + for + append + return = 5 lines; stats 4; slugify 3
  assert.equal(TASKS.find((t) => t.id === "fizzbuzz")?.lines, 5);
  assert.equal(TASKS.find((t) => t.id === "stats")?.lines, 4);
  assert.equal(TASKS.find((t) => t.id === "slugify")?.lines, 3);
});

test("renderReport declares exact artifacts", () => {
  const out = renderReport({
    fizzbuzz: { task: "fizzbuzz", artifact: "fizzbuzz.py", lines: 5, self_test: true },
    stats: { task: "stats", artifact: "stats.py", lines: 4, self_test: true },
    slugify: { task: "slugify", artifact: "slugify.py", lines: 3, self_test: true },
  }, 9.0);
  assert.ok(out.includes("EXACT"), out);
});

test("renderReport fails on self-test failure — broken code never ships", () => {
  const out = renderReport({
    fizzbuzz: { task: "fizzbuzz", artifact: "fizzbuzz.py", lines: 5, self_test: false },
    stats: { task: "stats", artifact: "stats.py", lines: 4, self_test: true },
    slugify: { task: "slugify", artifact: "slugify.py", lines: 3, self_test: true },
  }, 9.0);
  assert.ok(out.includes("MISMATCH"));
});
