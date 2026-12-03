import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, verdict, run, driveToMfaWall, type BrowserLike, type ClientLike, type RuntimeLike } from "./main.ts";

test("PORTAL is self-contained with the three-stage flow", () => {
  assert.ok(PORTAL.includes("MFA_CODE"));
  assert.ok(PORTAL.includes("signin"));
  assert.ok(PORTAL.includes("Verification required"));
  assert.ok(PORTAL.includes("Balance:"));
});

test("verdict requires all four conditions", () => {
  const base = { viewLinkLive: true, agentBlockedDuringHumanMode: true, agentResumedAfterHandback: true, flowCompleted: true };
  assert.ok(verdict(base).includes("HOLDS"));
  for (const k of Object.keys(base) as (keyof typeof base)[]) {
    assert.ok(verdict({ ...base, [k]: false }).includes("PROOF FAILED"), `fails without ${k}`);
  }
});

function fakeBrowser(opts: { throwInHumanMode?: boolean }): BrowserLike & { modes: string[] } {
  const modes: string[] = [];
  let mode = "shared";
  return {
    modes,
    async open() { return { browserId: "b1" }; },
    async close() {},
    async navigate() {},
    async fill() {
      if (mode === "human") throw new Error("precondition failed: control mode is human");
    },
    async click() {},
    async evaluate(_r, _b, expr: string) {
      if (expr.includes("title")) return { result: mode === "shared" ? "Verification required" : "Account" };
      return { result: "" };
    },
    async view() { return { watchUrl: "https://view.example/x?vt=tok" }; },
    async viewControl(_r, _b, m: string) { mode = m; modes.push(m); },
  };
}

function fakeSandbox(log: string[]): RuntimeLike {
  return {
    runtimeId: "rt",
    file: { async write() {} },
    async runCmd(_c, opts) {
      const j = (opts.args ?? []).join(" ");
      if (j.includes("curl") && j.includes("8000")) return { success: true, stdout: "up\n", stderr: "", exitCode: 0 };
      if (j.includes("curl") && j.includes("view.example")) { log.push("viewprobe"); return { success: true, stdout: "200", stderr: "", exitCode: 0 }; }
      return { success: true, stdout: "ok", stderr: "", exitCode: 0 };
    },
    async kill() { log.push("kill"); },
  };
}

test("run: verify mode proves the two-way contract and cleans up", async () => {
  const log: string[] = [];
  const browser = fakeBrowser({});
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ status: 200, arrayBuffer: async () => new ArrayBuffer(0) })) as never;
  try {
  // fill throws in human mode — but the first fill for #code in verify mode
  // happens in agent mode after handback; the title flip simulates completion
  const client: ClientLike = { create: async () => fakeSandbox(log), browser };
  const proof = await run(client, false);
  assert.equal(proof.viewLinkLive, true, "view link probed live");
  assert.equal(proof.agentBlockedDuringHumanMode, true);
  assert.ok(browser.modes.includes("human") && browser.modes.includes("agent"), "both transitions happened");
  assert.ok(browser.modes.indexOf("human") < browser.modes.indexOf("agent"), "human before handback");
  assert.ok(log.includes("kill"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("driveToMfaWall fills both fields before submit", async () => {
  const order: string[] = [];
  const browser = {
    async navigate() { order.push("nav"); },
    async fill(_r: string, _b: string, t: object) { order.push(`fill:${(t as { value: string }).value}`); },
    async click() { order.push("click"); },
    async evaluate() { return { result: "Verification required" }; },
  };
  await driveToMfaWall(browser as never, "rt", "br");
  assert.deepEqual(order, ["nav", "fill:#user", "fill:#password", "click"]);
});

test("run: interactive mode waits for the human then completes", async () => {
  const log: string[] = [];
  const browser = fakeBrowser({});
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ status: 200, arrayBuffer: async () => new ArrayBuffer(0) })) as never;
  try {
    const client: ClientLike = { create: async () => fakeSandbox(log), browser };
    // the fake flips its title to "Account" once control leaves shared mode —
    // exactly what the interactive wait loop watches for after the human acts
    const proof = await run(client, true);
    assert.equal(proof.viewLinkLive, true);
    assert.equal(proof.agentBlockedDuringHumanMode, true);
    assert.equal(proof.flowCompleted, true);
    assert.ok(log.includes("kill"));
  } finally {
    globalThis.fetch = realFetch;
  }
});
