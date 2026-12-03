import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, analyzeLog, renderProof, run, type ClientLike, type RuntimeLike } from "./main.ts";

test("parseArgs defaults", () => {
  const a = parseArgs([]);
  assert.equal(a.pauseSeconds, 15);
  assert.equal(a.runSeconds, 6);
  assert.throws(() => parseArgs(["--pause-seconds", "0"]), /invalid/);
});

test("analyzeLog: unbroken sequence with frozen clock passes", () => {
  const lines = Array.from({ length: 60 }, (_, i) => `${i + 1} ${(i * 0.2).toFixed(2)}`);
  const proof = analyzeLog(lines, 15);
  assert.equal(proof.sequenceUnbroken, true);
  assert.equal(proof.clockFrozen, true);
  assert.equal(proof.totalLines, 60);
});

test("analyzeLog: a restarted sequence breaks the proof", () => {
  const lines = ["1 0.20", "2 0.40", "1 0.60", "2 0.80"];
  assert.equal(analyzeLog(lines, 15).sequenceUnbroken, false);
});

test("analyzeLog: a clock gap while paused breaks clockFrozen", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `${i + 1} ${(i * 0.2 + (i > 15 ? 20 : 0)).toFixed(2)}`);
  const proof = analyzeLog(lines, 15);
  assert.equal(proof.sequenceUnbroken, true);
  assert.equal(proof.clockFrozen, false, "a 20s timestamp gap means the clock moved while nothing wrote");
});

test("renderProof verdict reflects the two conditions", () => {
  assert.ok(renderProof({ totalLines: 50, maxGapSeconds: 0.2, pausedWallSeconds: 15, sequenceUnbroken: true, clockFrozen: true }).includes("PROOF HOLDS"));
  assert.ok(renderProof({ totalLines: 50, maxGapSeconds: 0.2, pausedWallSeconds: 15, sequenceUnbroken: false, clockFrozen: true }).includes("PROOF FAILED"));
});

test("run: full lifecycle on a fake — launch, pause, resume, read, kill", async () => {
  const log: string[] = [];
  const fake: RuntimeLike = {
    runtimeId: "fake",
    file: {
      async write(path: string) { log.push(`write:${path.split("/").pop()}`); },
      async read() {
        log.push("read");
        return { content: Array.from({ length: 50 }, (_, i) => `${i + 1} ${(i * 0.2).toFixed(2)}`).join("\n") };
      },
    },
    async runCmd() { log.push("launch"); return { success: true, stdout: "started\n", stderr: "", exitCode: 0 }; },
    async pause() { log.push("pause"); },
    async resume() { log.push("resume"); },
    async kill() { log.push("kill"); },
  };
  const client: ClientLike = { create: async () => fake };
  const proof = await run(client, { pauseSeconds: 1, runSeconds: 1 });
  assert.equal(proof.sequenceUnbroken, true);
  const order = ["write:counter.py", "launch", "pause", "resume", "read", "kill"];
  assert.deepEqual(order.map((s) => log.indexOf(s)).every((idx, i, arr) => idx >= 0 && (i === 0 || arr[i - 1] < idx)), true, `lifecycle order wrong: ${log}`);
});

test("run: kill happens even when launch fails", async () => {
  const log: string[] = [];
  const fake: RuntimeLike = {
    runtimeId: "fake",
    file: { async write() {}, async read() { return { content: "" }; } },
    async runCmd() { return { success: false, stdout: "", stderr: "boom", exitCode: 1 }; },
    async pause() {}, async resume() {},
    async kill() { log.push("kill"); },
  };
  await assert.rejects(() => run({ create: async () => fake }, { pauseSeconds: 1, runSeconds: 1 }), /launch failed/);
  assert.ok(log.includes("kill"));
});
