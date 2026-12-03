#!/usr/bin/env tsx
/**
 * End-to-end UI testing in CI — real browser walkthroughs of a checkout flow
 * inside an ephemeral runtime, red-then-green like a real pull request.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start        runs the suite against the buggy build, then the fixed one
 *
 * The artifact: a failing check with screenshot evidence, then the same check
 * passing — the exact shape reviewers see on a PR.
 */
import { GravixLayer } from "gravixlayer";
import { mkdirSync, writeFileSync } from "node:fs";

const TEMPLATE = process.env.GUIDE_TEMPLATE ?? "browser-medium";
const WORKDIR = "/workspace/shop";

/** The demo application — original, self-contained, one file per version. */
export function appSource(version: "buggy" | "fixed"): string {
  // v1 bug: the checkout form never validates the email field, so orders
  // with a blank email are accepted — the suite's assertion catches it.
  const validation = version === "fixed"
    ? 'if "@" not in email:\n        return "email required", 422'
    : "";
  return `from flask import Flask, request, jsonify
app = Flask(__name__)

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:40px auto">
<h1>Checkout</h1>
<form id="checkout" method="post" action="javascript:void(0)">
  <label>Email <input id="email" name="email" type="text"></label><br><br>
  <label>Card <input id="card" name="card" type="text" maxlength="16"></label><br><br>
  <button id="place-order" type="button"
    onclick="fetch('/order',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:document.getElementById('email').value,card:document.getElementById('card').value})})
      .then(r=>r.text().then(t=>{document.getElementById('result').textContent = r.ok ? 'Order confirmed: '+t : 'Rejected: '+t}))">
    Place order</button>
</form>
<p id="result" role="status"></p>
</body></html>"""

@app.route("/")
def index():
    return PAGE

@app.route("/order", methods=["POST"])
def order():
    data = request.get_json(force=True)
    email = data.get("email", "")
    ${validation}
    return jsonify({"order_id": "ord_781", "email": email})

app.run(host="127.0.0.1", port=8000)
`;
}

export interface FlowResult {
  step: string;
  ok: boolean;
  detail: string;
}

/** The test suite — the same assertions run against both builds. */
export function buildSuite(): { name: string; steps: string[] } {
  return {
    name: "checkout accepts only valid email",
    steps: [
      "navigate to /",
      "fill #email with an invalid address",
      "fill #card with a test number",
      "click #place-order",
      "assert the order is rejected",
    ],
  };
}

export interface BrowserLike {
  navigate(runtimeId: string, browserId: string, url: string, opts?: object): Promise<unknown>;
  fill(runtimeId: string, browserId: string, target: object, opts?: object & { text?: string }): Promise<unknown>;
  type(runtimeId: string, browserId: string, target: object, text: string, opts?: object): Promise<unknown>;
  click(runtimeId: string, browserId: string, target: object, opts?: object): Promise<unknown>;
  evaluate(runtimeId: string, browserId: string, expression: string, opts?: object): Promise<unknown>;
  screenshot(runtimeId: string, browserId: string, opts?: object): Promise<{ data: string }>;
  open(runtimeId: string, opts?: object): Promise<{ browserId: string }>;
  close(runtimeId: string, browserId: string): Promise<unknown>;
}

export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }>;
  kill(): Promise<unknown>;
}

export interface ClientLike {
  create(opts?: object): Promise<RuntimeLike>;
  browser: BrowserLike;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function serveApp(sandbox: RuntimeLike, version: "buggy" | "fixed"): Promise<void> {
  await sandbox.file.write(`${WORKDIR}/app.py`, appSource(version));
  await sandbox.runCmd("sh", { args: ["-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"], timeout: 240 });
  await sandbox.runCmd("sh", { args: ["-c", `[ -f ${WORKDIR}/app.pid ] && kill $(cat ${WORKDIR}/app.pid) 2>/dev/null; sleep 1; nohup python3 ${WORKDIR}/app.py > ${WORKDIR}/app.log 2>&1 & echo $! > ${WORKDIR}/app.pid; echo launched`], timeout: 30 });
  for (let i = 0; i < 40; i++) {
    const probe = await sandbox.runCmd("sh", { args: ["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"], timeout: 15 });
    if (probe.stdout.includes("up")) return;
    await sleep(500);
  }
  const logtail = await sandbox.runCmd("sh", { args: ["-c", `tail -5 ${WORKDIR}/app.log 2>/dev/null || echo no-log`], timeout: 15 });
  throw new Error(`app never came up — app.log tail: ${logtail.stdout.slice(-300)}`);
}

function evalText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["result", "value", "text"]) if (typeof o[k] === "string") return o[k] as string;
    return JSON.stringify(o);
  }
  return String(v);
}

/** Run the checkout suite against whatever build is currently serving. */
export async function runSuite(browser: BrowserLike, runtimeId: string, browserId: string): Promise<{ pass: boolean; results: FlowResult[] }> {
  const results: FlowResult[] = [];
  const record = (step: string, ok: boolean, detail = "") => results.push({ step, ok, detail });
  try {
    await browser.navigate(runtimeId, browserId, "http://127.0.0.1:8000/", { waitUntil: "load" });
    record("navigate to /", true);
    await browser.fill(runtimeId, browserId, { by: "css", value: "#email" }, { text: "not-an-email" } as never);
    record("fill #email with an invalid address", true);
    await browser.fill(runtimeId, browserId, { by: "css", value: "#card" }, { text: "4242424242424242" } as never);
    record("fill #card with a test number", true);
    await browser.click(runtimeId, browserId, { by: "css", value: "#place-order" }, {});
    record("click #place-order", true);
    // synchronize on the outcome, never the clock: the click's fetch resolves
    // when it resolves — poll the result element with a bounded budget
    let text = "";
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const raw = await browser.evaluate(runtimeId, browserId, "document.getElementById('result').textContent", { awaitPromise: true });
      text = evalText(raw);
      if (text.length > 0) break;
      await sleep(200);
    }
    const rejected = text.includes("Rejected");
    record("assert the order is rejected", rejected, `result text: ${text.slice(0, 80)}`);
    const shot = await browser.screenshot(runtimeId, browserId, { format: "png" });
    const dir = process.env.ARTIFACT_DIR ?? "artifacts";
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/check-${rejected ? "pass" : "fail"}.png`, Buffer.from(shot.data, "base64"));
  } catch (e) {
    record("execution", false, e instanceof Error ? e.message.slice(0, 160) : String(e));
  }
  return { pass: results.every((r) => r.ok), results };
}

export async function run(client: ClientLike): Promise<{ buggyPass: boolean; fixedPass: boolean }> {
  const sandbox = await client.create();
  let browserId: string | undefined;
  try {
    await serveApp(sandbox, "buggy");
    const b = await client.browser.open(sandbox.runtimeId, { headless: true });
    browserId = b.browserId;

    console.log("check run 1/2 — pull request build (contains the defect)…");
    const buggy = await runSuite(client.browser, sandbox.runtimeId, browserId);
    for (const r of buggy.results) console.log(`  ${r.ok ? "✓" : "✗"} ${r.step}${r.detail ? ` — ${r.detail}` : ""}`);
    console.log(`check result: ${buggy.pass ? "PASS" : "FAIL"}`);

    console.log("\ncheck run 2/2 — after the fix lands…");
    await serveApp(sandbox, "fixed");
    const fixed = await runSuite(client.browser, sandbox.runtimeId, browserId);
    for (const r of fixed.results) console.log(`  ${r.ok ? "✓" : "✗"} ${r.step}${r.detail ? ` — ${r.detail}` : ""}`);
    console.log(`check result: ${fixed.pass ? "PASS" : "FAIL"}`);

    return { buggyPass: buggy.pass, fixedPass: fixed.pass };
  } finally {
    if (browserId) await client.browser.close(sandbox.runtimeId, browserId).catch(() => {});
    try {
      await sandbox.kill();
    } catch (e) {
      console.error(`cleanup failure: ${sandbox.runtimeId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async () => (await gx.runtime.create({ template: TEMPLATE })) as unknown as RuntimeLike,
    browser: gx.runtime.browser as unknown as BrowserLike,
  };
  const outcome = await run(client);
  console.log(`\nsummary: PR build ${outcome.buggyPass ? "PASS" : "FAIL"} → fixed build ${outcome.fixedPass ? "PASS" : "FAIL"}`);
  // the artifact contract: red then green
  return !outcome.buggyPass && outcome.fixedPass ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .then((code) => process.exit(code))
    .catch((e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
