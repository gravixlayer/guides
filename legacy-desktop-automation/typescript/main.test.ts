import { test } from "node:test";
import assert from "node:assert/strict";
import { PROBE_STRING, discoverTerminal, proveInputInjection, captureVisualEvidence, renderReport, type MachineLike, type CmdResult } from "./main.ts";

function fakeMachine(log: string[], opts: { terminal?: string; echo?: boolean } = {}): MachineLike {
  const terminal = opts.terminal ?? "/usr/bin/xterm";
  const echoes = opts.echo ?? true;
  return {
    runtimeId: "rt-fake",
    file: { async write() {} },
    async runCmd(cmd: string, opts2: { args?: string[] }): Promise<CmdResult> {
      const joined = [cmd, ...(opts2.args ?? [])].join(" ");
      if (joined.includes("command -v")) return { success: true, stdout: `${terminal}\n`, stderr: "", exitCode: 0 };
      if (joined.startsWith("cat")) return { success: true, stdout: echoes ? `${PROBE_STRING}\n` : "", stderr: "", exitCode: 0 };
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async kill() {},
  };
}

function fakeDisplay(log: string[]): any {
  return {
    async enable() { log.push("display:enable"); },
    async status() { return { enabled: true }; },
    async type(_r: string, text: string) { log.push(`type:${text}`); },
    async press(_r: string, key: string) { log.push(`press:${key}`); },
    async screenshot(_r: string) { return { data: `png-bytes-${log.length}` } };
  };
}

test("discoverTerminal probes the image honestly", async () => {
  const terminal = await discoverTerminal(fakeMachine([]));
  assert.equal(terminal, "/usr/bin/xterm");
});

test("discoverTerminal throws when the image has no terminal", async () => {
  const m = fakeMachine([]);
  (m as any).runCmd = async () => ({ success: false, stdout: "", stderr: "", exitCode: 1 });
  await assert.rejects(() => discoverTerminal(m), /no terminal/);
});

test("proveInputInjection types the probe and presses enter", async () => {
  const log: string[] = [];
  const proof = await proveInputInjection(fakeDisplay(log), fakeMachine(log));
  assert.equal(proof.matches, true);
  assert.ok(log.includes("display:enable"));
  assert.ok(log.includes(`type:${PROBE_STRING}`));
  assert.ok(log.includes("press:enter"));
  assert.ok(log.indexOf("display:enable") < log.indexOf(`type:${PROBE_STRING}`));
});

test("proveInputInjection reports mismatch honestly", async () => {
  const proof = await proveInputInjection(fakeDisplay([]), fakeMachine([], { echo: false }));
  assert.equal(proof.matches, false);
});

test("captureVisualEvidence compares screenshot content", async () => {
  const visual = await captureVisualEvidence(fakeDisplay([]), fakeMachine([]));
  assert.equal(visual.differs, true); // fake produces distinct content per call
  assert.ok(visual.beforeBytes > 0);
});

test("renderReport surfaces the physical proof", () => {
  const out = renderReport(
    { typed: PROBE_STRING, echoed: PROBE_STRING, matches: true },
    { beforeBytes: 100, afterBytes: 120, differs: true }, 45.2);
  assert.ok(out.includes("PROOF HOLDS"));
  assert.ok(out.includes("no API, no DOM"));
});
