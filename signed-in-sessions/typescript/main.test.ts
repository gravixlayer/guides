import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, signInAndCaptureToken, workerAccessesAccount, renderReport, type MachineLike, type CmdResult } from "./main.ts";

test("portal fixture is stateless signed-token auth — the portability primitive", () => {
  // validation is HMAC, not a server-side session store — the token verifies
  // anywhere the secret exists, no shared state, exactly like a JWT
  assert.ok(PORTAL.includes("hmac.new"));
  assert.ok(PORTAL.includes("compare_digest"));
  assert.ok(!PORTAL.includes("SESSIONS"));
  assert.ok(PORTAL.includes("Set-Cookie"));
  assert.ok(PORTAL.includes("signed-in-as"));
  assert.ok(PORTAL.includes("correct-horse"));
  // unauthorized access must be denied — the auth is meaningful
  assert.ok(PORTAL.includes("login required"));
});

function fakeMachine(log: string[], opts: { token?: string; user?: string } = {}): MachineLike {
  const token = opts.token ?? "abcdef1234567890";
  const user = opts.user ?? "ops@example.com";
  return {
    runtimeId: "fake",
    file: { async write() {} },
    async runCmd(): Promise<CmdResult> {
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    browser: {
      async open() { return { browserId: "b1" }; },
      async navigate(_b: string, url: string) { log.push(`nav:${url}`); },
      async fill(_b: string, target: any, o: any) { log.push(`fill:${target.value}`); },
      async click(_b: string, target: any) { log.push(`click:${target.value}`); },
      async evaluate(_b: string, expr: string) {
        if (expr === "document.cookie") return { value: `session=${token}` };
        if (expr.startsWith("document.cookie =")) { log.push(`inject:${expr}`); return { value: "" }; }
        return { value: JSON.stringify({ user, balance: "balance: $48,210.55" }) };
      },
      async close() {},
    },
    async kill() {},
  };
}

test("signInAndCaptureToken drives the real form and extracts the cookie token", async () => {
  const log: string[] = [];
  const token = await signInAndCaptureToken(fakeMachine(log));
  assert.equal(token, "abcdef1234567890");
  // the sign-in is a real form flow, in order
  assert.ok(log.some((l) => l === "fill:#user"));
  assert.ok(log.some((l) => l === "fill:#password"));
  assert.ok(log.some((l) => l === "click:#signin"));
});

test("signInAndCaptureToken throws when no token materializes", async () => {
  const m = fakeMachine([]);
  (m.browser as any).evaluate = async () => ({ value: "" });
  await assert.rejects(() => signInAndCaptureToken(m), /no session token/);
});

test("workerAccessesAccount injects the token and never touches the login form", async () => {
  const log: string[] = [];
  const result = await workerAccessesAccount(fakeMachine(log), "tok123");
  assert.equal(result.user, "ops@example.com");
  // the injection carries the token
  const inject = log.find((l) => l.startsWith("inject:"));
  assert.ok(inject?.includes("session=tok123"), `injection must carry the token: ${inject}`);
  // no form fills — the worker never signs in
  assert.ok(!log.some((l) => l.startsWith("fill:")), "worker must never touch the login form");
});

test("renderReport proves one sign-in fanned out", () => {
  const out = renderReport("abcdef1234567890", [
    { user: "ops@example.com", balance: "balance: $48,210.55" },
    { user: "ops@example.com", balance: "balance: $48,210.55" },
  ], 41.5);
  assert.ok(out.includes("sign-in events: 1"));
  assert.ok(out.includes("injected 2 times"));
  assert.ok(out.includes("abcdef12")); // truncated token only — never the full secret
  assert.ok(!out.includes("abcdef1234567890"));
});
