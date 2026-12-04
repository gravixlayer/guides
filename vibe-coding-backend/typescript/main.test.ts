import { test } from "node:test";
import assert from "node:assert/strict";
import { scaffoldAndRun, proveWarmResume, renderReport, APP, type RuntimeLike, type CmdResult } from "./main.ts";

test("the app fixture is a real web server", () => {
  assert.ok(APP.includes("HTTPServer"));
  assert.ok(APP.includes("/healthz"));
  assert.ok(APP.includes("fixture-shop"));
});

function fakeEnv(log: string[], opts: { healthy?: boolean } = {}): RuntimeLike {
  const healthy = opts.healthy ?? true;
  return {
    runtimeId: "fake",
    file: { async write() {} },
    async runCmd(cmd: string, opts2: { args?: string[]; background?: boolean }): Promise<CmdResult> {
      const joined = (opts2.args ?? []).join(" ");
      if (opts2.background && cmd === "python3") { log.push("boot"); return { success: true, stdout: "", stderr: "", exitCode: 0 }; }
      if (cmd === "curl" && joined.includes("healthz")) return { success: healthy, stdout: healthy ? '{"status":"ok"}' : "", stderr: healthy ? "" : "connection refused", exitCode: healthy ? 0 : 7 };
      if (cmd === "curl") return { success: true, stdout: healthy ? "<h1>fixture-shop</h1>" : "", stderr: "", exitCode: 0 };
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async pause() { log.push("pause"); },
    async resume() { log.push("resume"); },
    async kill() { log.push("kill"); },
  };
}

test("scaffoldAndRun boots the dev server and proves it serves", async () => {
  const log: string[] = [];
  const result = await scaffoldAndRun(fakeEnv(log));
  assert.deepEqual(result, { healthy: true, servingHtml: true });
  assert.ok(log.includes("boot"));
});

test("scaffoldAndRun throws when the server never boots", async () => {
  await assert.rejects(() => scaffoldAndRun(fakeEnv([], { healthy: false })), /dev server failed/);
});

test("proveWarmResume pauses then resumes then re-probes", async () => {
  const log: string[] = [];
  const warm = await proveWarmResume(fakeEnv(log));
  assert.equal(warm.survivedPause, true);
  assert.ok(warm.latencyMs >= 0);
  assert.ok(log.indexOf("pause") < log.indexOf("resume"));
});

test("proveWarmResume requires pause/resume support", async () => {
  const env = fakeEnv([]);
  delete env.pause;
  await assert.rejects(() => proveWarmResume(env), /does not expose/);
});

test("renderReport surfaces both proofs", () => {
  const out = renderReport({ healthy: true, servingHtml: true }, { survivedPause: true, latencyMs: 180 }, 22.5);
  assert.ok(out.includes("healthy"));
  assert.ok(out.includes("survived pause/resume"));
  assert.ok(out.includes("180ms"));
});
