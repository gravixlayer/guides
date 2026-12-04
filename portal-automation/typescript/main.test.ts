import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, portalFixture, renderReport, fileClaim, CARRIERS } from "./main.ts";

test("parseArgs validates portal count", () => {
  assert.equal(parseArgs([]).portals, 3);
  assert.equal(parseArgs(["--portals", "1"]).portals, 1);
  assert.throws(() => parseArgs(["--portals", "0"]), /invalid/);
  assert.throws(() => parseArgs(["--portals", "9"]), /invalid/);
});

test("portal fixture is a real stateful multi-step web app", () => {
  const html = portalFixture("meridian", 8080);
  assert.ok(html.includes("do_GET") && html.includes("do_POST"));
  assert.ok(html.includes("/login") && html.includes("/claims/submit"));
  assert.ok(html.includes("correct-horse")); // the fixture credential
  assert.ok(html.includes("confirmation-number"));
  assert.ok(html.includes("SESSIONS")); // real session state — login is meaningful
});

function fakeMachine(log: string[], opts: { confirmation?: string } = {}): any {
  const confirmation = opts.confirmation ?? "ABC123DEF456";
  return {
    file: { async write() {} },
    async runCmd(_c: string, _o: any) {
      log.push("server-up");
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    browser: {
      async open() { log.push("browser:open"); return { browserId: "b1" }; },
      async navigate(bid: string, url: string) { log.push(`nav:${url}`); },
      async fill(bid: string, target: { by: string; value: string }, opts2: { text: string }) { log.push(`type:${target.value}=${opts2.text}`); },
      async click(bid: string, target: { by: string; value: string }) { log.push(`click:${target.value}`); },
      async evaluate() { return { value: confirmation }; },
      async close() { log.push("browser:close"); },
    },
    async kill() { log.push("kill"); },
  };
}

test("fileClaim drives the full sign-in → form → confirmation flow", async () => {
  const log: string[] = [];
  const claim = await fileClaim(fakeMachine(log), "meridian", 8080);
  assert.equal(claim.carrier, "meridian");
  assert.equal(claim.confirmation, "ABC123DEF456");
  // ordering matters: sign-in before filing
  const types = log.filter((l) => l.startsWith("type:"));
  assert.deepEqual(types[0], "type:#user=adjuster");
  assert.deepEqual(types[1], "type:#password=correct-horse");
  assert.ok(log.indexOf("click:#signin") < log.indexOf("click:#file-claim"));
  assert.ok(types.some((t) => t.includes("#policy")));
  assert.ok(types.some((t) => t.includes("#amount")));
});

test("fileClaim throws when the portal issues no confirmation", async () => {
  const log: string[] = [];
  await assert.rejects(() => fileClaim(fakeMachine(log, { confirmation: "" }), "aegis", 8081), /no confirmation number/);
});

test("renderReport shows parallel wall-clock proof", () => {
  const out = renderReport([
    { carrier: "meridian", confirmation: "X1", wallSeconds: 8 },
    { carrier: "aegis", confirmation: "X2", wallSeconds: 8.2 },
  ], 9.1);
  assert.ok(out.includes("meridian: confirmation X1"));
  assert.ok(out.includes("2 portals in the time of one"));
});

test("carrier list is fixed fixture data", () => {
  assert.deepEqual(CARRIERS, ["meridian", "aegis", "sentinel"]);
});
