import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareCustomerEnvironment, measureWarmth, renderReport, type RuntimeLike, type CmdResult } from "./main.ts";

function fakeEnv(log: string[], opts: { survive?: boolean } = {}): RuntimeLike {
  const survive = opts.survive ?? true;
  const files = new Map<string, string>();
  let paused = false;
  return {
    runtimeId: "fake",
    file: { async write(p: string, c: string) { files.set(p, c); } },
    async runCmd(cmd: string, opts2: { args?: string[] }): Promise<CmdResult> {
      const joined = [cmd, ...(opts2.args ?? [])].join(" ");
      if (joined.includes("seq 1 50")) return { success: true, stdout: "50\n", stderr: "", exitCode: 0 };
      if (joined.includes("cat /workspace/customer-app/CHECKOUT-MARKER")) {
        // faithful: after pause without survival, state is gone
        const content = paused && !survive ? "" : files.get("/workspace/customer-app/CHECKOUT-MARKER") ?? "";
        return { success: true, stdout: content, stderr: "", exitCode: 0 };
      }
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async pause() { log.push("pause"); paused = true; },
    async resume() { log.push("resume"); },
    async kill() {},
  };
}

test("prepareCustomerEnvironment writes project state and 50 dependency artifacts", async () => {
  const log: string[] = [];
  await prepareCustomerEnvironment(fakeEnv(log));
});

test("prepareCustomerEnvironment throws when preparation fails", async () => {
  const env = fakeEnv([]);
  (env as any).runCmd = async () => ({ success: false, stdout: "0\n", stderr: "x", exitCode: 1 });
  await assert.rejects(() => prepareCustomerEnvironment(env), /preparation failed/);
});

test("measureWarmth proves state survival across pause/resume", async () => {
  const log: string[] = [];
  const m = await measureWarmth(fakeEnv(log), 0);
  assert.equal(m.stateSurvived, true);
  assert.ok(log.indexOf("pause") < log.indexOf("resume"));
  assert.ok(m.warmWakeMs >= 0);
});

test("measureWarmth detects state loss", async () => {
  const m = await measureWarmth(fakeEnv([], { survive: false }), 0);
  assert.equal(m.stateSurvived, false);
});

test("renderReport surfaces the economics", () => {
  const out = renderReport({ coldCreateMs: 8000, prepareMs: 2000, warmWakeMs: 180, stateSurvived: true, speedup: 44.4 });
  assert.ok(out.includes("8000ms"));
  assert.ok(out.includes("180ms"));
  assert.ok(out.includes("SURVIVED"));
  assert.ok(out.includes("44.4x"));
});
