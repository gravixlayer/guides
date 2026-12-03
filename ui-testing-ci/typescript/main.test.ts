import { test } from "node:test";
import assert from "node:assert/strict";
import { appSource, buildSuite, runSuite, run, type BrowserLike, type ClientLike, type RuntimeLike } from "./main.ts";

test("appSource: the buggy build lacks email validation, the fixed build has it", () => {
  assert.ok(!appSource("buggy").includes("email required"));
  assert.ok(appSource("fixed").includes("email required"));
  // both serve the same page shell — the defect is backend validation only
  for (const v of ["buggy", "fixed"] as const) {
    assert.ok(appSource(v).includes("place-order"));
    assert.ok(appSource(v).includes('app.run(host="127.0.0.1", port=8000)'));
  }
});

test("buildSuite encodes the red-green assertion", () => {
  const s = buildSuite();
  assert.ok(s.steps.some((x) => x.includes("rejected")));
  assert.equal(s.steps.length, 5);
});

function fakeBrowser(behavior: { resultText: string; failAt?: string }): BrowserLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async open() { return { browserId: "br-1" }; },
    async close() {},
    async navigate() { calls.push("navigate"); if (behavior.failAt === "navigate") throw new Error("net::ERR"); },
    async fill(_r, _b, target) { calls.push(`fill:${(target as { value: string }).value}`); },
    async type() {},
    async click(_r, _b, target) { calls.push(`click:${(target as { value: string }).value}`); },
    async evaluate() { return { result: behavior.resultText }; },
    async screenshot() { return { data: "base64" }; },
  };
}

test("runSuite passes when the order is rejected", async () => {
  const browser = fakeBrowser({ resultText: "Rejected: email required" });
  const out = await runSuite(browser, "rt", "br");
  assert.equal(out.pass, true);
  assert.equal(out.results.length, 5);
  assert.ok(browser.calls.includes("click:#place-order"));
});

test("runSuite fails when the order is wrongly accepted", async () => {
  const browser = fakeBrowser({ resultText: "Order confirmed: ord_781" });
  const out = await runSuite(browser, "rt", "br");
  assert.equal(out.pass, false);
  assert.equal(out.results.at(-1)!.ok, false);
  assert.ok(out.results.at(-1)!.detail.includes("Order confirmed"));
});

test("runSuite records execution failure rather than throwing", async () => {
  const browser = fakeBrowser({ resultText: "", failAt: "navigate" });
  const out = await runSuite(browser, "rt", "br");
  assert.equal(out.pass, false);
  assert.ok(out.results.some((r) => r.step === "execution" && !r.ok));
});

test("run: red-then-green lifecycle with cleanup on every path", async () => {
  const log: string[] = [];
  let serveCount = 0;
  const sandbox: RuntimeLike = {
    runtimeId: "rt-1",
    file: { async write() {} },
    async runCmd(_cmd, opts) {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("curl")) { log.push("probe"); return { success: true, stdout: "up\n", stderr: "", exitCode: 0 }; }
      if (joined.includes("nohup")) { serveCount++; log.push(`serve:${serveCount}`); }
      return { success: true, stdout: "ok\n", stderr: "", exitCode: 0 };
    },
    async kill() { log.push("kill"); },
  };
  const fakeB = fakeBrowser({ resultText: "" });
  // first suite run sees acceptance (bug), second sees rejection (fix)
  let evals = 0;
  fakeB.evaluate = async () => ({ result: ++evals === 1 ? "Order confirmed: ord_781" : "Rejected: email required" }) as never;
  const client: ClientLike = { create: async () => sandbox, browser: fakeB };
  const out = await run(client);
  assert.equal(out.buggyPass, false, "buggy build must fail the check");
  assert.equal(out.fixedPass, true, "fixed build must pass the check");
  assert.equal(serveCount, 2, "app re-served for the fixed build");
  assert.ok(log.includes("kill"), "runtime destroyed");
});
