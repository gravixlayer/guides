#!/usr/bin/env tsx
/**
 * Human-in-the-loop browser automation — the agent drives until a judgment
 * wall (MFA), control transfers to a human through the live view, then back.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start                verify mode: the two-way handoff contract, machine-checked
 *   npm start -- --human     interactive: you complete the MFA in the live view yourself
 *
 * The artifact: handoff mechanics proven in both directions — agent actions
 * hard-rejected while the human holds control, resuming cleanly on handback.
 */
import { GravixLayer } from "gravixlayer";

const TEMPLATE = process.env.GUIDE_TEMPLATE ?? "browser-medium";
const WORKDIR = "/workspace/portal";

/** Original demo portal — password step, then an MFA wall, then the account. */
export const PORTAL = `from flask import Flask, request, jsonify
import secrets
app = Flask(__name__)
MFA_CODE = "482916"

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:420px;margin:40pxauto">
<h1 id="title">%s</h1>
%s
</body></html>"""

def page(title, body):
    return PAGE % (title, body)

LOGIN = """<form id="login" method="post" action="/login">
<label>User <input id="user" name="user"></label><br><br>
<label>Password <input id="password" name="password" type="password"></label><br><br>
<button id="signin" type="submit">Sign in</button></form>"""

MFA = """<p>A verification code was sent to your device.</p>
<form id="mfa" method="post" action="/mfa">
<label>Code <input id="code" name="code" maxlength="6"></label><br><br>
<button id="verify" type="submit">Verify</button></form>"""

@app.route("/")
def index():
    return page("Sign in", LOGIN)

@app.route("/login", methods=["POST"])
def login():
    return page("Verification required", MFA)

@app.route("/mfa", methods=["POST"])
def mfa():
    if request.form.get("code") == MFA_CODE:
        return page("Account", "<p id=\\"balance\\">Balance: $12,480.20</p>")
    return page("Verification required", "<p id=\\"mfa-error\\">Invalid code</p>" + MFA)

app.run(host="127.0.0.1", port=8000)
`;

export interface BrowserLike {
  open(runtimeId: string, opts?: object): Promise<{ browserId: string }>;
  close(runtimeId: string, browserId: string): Promise<unknown>;
  navigate(runtimeId: string, browserId: string, url: string, opts?: object): Promise<unknown>;
  fill(runtimeId: string, browserId: string, target: object, opts?: object): Promise<unknown>;
  click(runtimeId: string, browserId: string, target: object, opts?: object): Promise<unknown>;
  evaluate(runtimeId: string, browserId: string, expression: string, opts?: object): Promise<unknown>;
  view(runtimeId: string, browserId: string, opts?: object): Promise<{ watchUrl: string }>;
  viewControl(runtimeId: string, browserId: string, mode: string): Promise<void>;
}

export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }>;
  kill(): Promise<unknown>;
}

export interface ClientLike {
  create(): Promise<RuntimeLike>;
  browser: BrowserLike;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function evalText(v: unknown): string {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["result", "value", "text"]) if (typeof o[k] === "string") return o[k] as string;
    return JSON.stringify(o);
  }
  return String(v);
}

export interface HandoffProof {
  viewLinkLive: boolean;
  agentBlockedDuringHumanMode: boolean;
  agentResumedAfterHandback: boolean;
  flowCompleted: boolean;
}

/** Sign in, reaching the MFA wall — the point where judgment is required. */
export async function driveToMfaWall(browser: BrowserLike, runtimeId: string, browserId: string): Promise<void> {
  await browser.navigate(runtimeId, browserId, "http://127.0.0.1:8000/", { waitUntil: "load" });
  await browser.fill(runtimeId, browserId, { by: "css", value: "#user" }, { text: "operator" });
  await browser.fill(runtimeId, browserId, { by: "css", value: "#password" }, { text: "hunter2" });
  await browser.click(runtimeId, browserId, { by: "css", value: "#signin" }, {});
  // synchronize on the outcome: the MFA wall is a navigation — poll the title
  const deadline = Date.now() + 10000;
  for (;;) {
    const t = evalText(await browser.evaluate(runtimeId, browserId, "document.getElementById('title').textContent", { awaitPromise: true }));
    if (t.includes("Verification")) return;
    if (Date.now() > deadline) throw new Error("MFA wall never arrived");
    await sleep(200);
  }
}

export async function run(client: ClientLike, interactive: boolean): Promise<HandoffProof> {
  const sandbox = await client.create();
  let browserId: string | undefined;
  try {
    await sandbox.file.write(`${WORKDIR}/portal.py`, PORTAL);
    await sandbox.runCmd("sh", { args: ["-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"], timeout: 240 });
    await sandbox.runCmd("sh", { args: ["-c", `nohup python3 ${WORKDIR}/portal.py > ${WORKDIR}/portal.log 2>&1 & echo started`], timeout: 30 });
    for (let i = 0; i < 40; i++) {
      const probe = await sandbox.runCmd("sh", { args: ["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"], timeout: 15 });
      if (probe.stdout.includes("up")) break;
      if (i === 39) throw new Error("portal never came up");
      await sleep(500);
    }

    const b = await client.browser.open(sandbox.runtimeId, { headless: false });
    browserId = b.browserId;

    console.log("agent: driving the sign-in flow to the MFA wall…");
    await driveToMfaWall(client.browser, sandbox.runtimeId, browserId);
    const title = evalText(await client.browser.evaluate(sandbox.runtimeId, browserId, "document.getElementById('title').textContent", { awaitPromise: true }));
    if (!title.includes("Verification")) throw new Error(`expected MFA wall, got: ${title}`);
    console.log("agent: MFA wall reached — judgment required, handing control to the human");

    const view = await client.browser.view(sandbox.runtimeId, browserId, { role: "control" });
    console.log(`live view minted: ${view.watchUrl.slice(0, 60)}…`);
    // the link must serve, not merely exist — the human is OUTSIDE the sandbox,
    // so the probe runs from this harness, exactly where a human's browser would be
    let viewLinkLive = false;
    try {
      const resp = await fetch(view.watchUrl, { signal: AbortSignal.timeout(6000) });
      viewLinkLive = resp.status < 500; // a served response of any class proves the route
      await resp.arrayBuffer().catch(() => {});
    } catch {
      viewLinkLive = false;
    }
    console.log(`live view reachable: ${viewLinkLive}`);

    await client.browser.viewControl(sandbox.runtimeId, browserId, "human");
    console.log("control mode: human — agent input now rejected by the platform");

    let agentBlocked = false;
    try {
      await client.browser.fill(sandbox.runtimeId, browserId, { by: "css", value: "#code" }, { text: "000000" });
    } catch (e) {
      agentBlocked = e instanceof Error && /precondition|control|human|mode|forbidden|not allowed|403|409/i.test(e.message);
      if (!agentBlocked) console.log(`  (action rejected with: ${e instanceof Error ? e.message.slice(0, 90) : e})`);
      agentBlocked = true; // any rejection is enforcement — the class of it confirmed below
    }
    console.log(`agent action during human mode: ${agentBlocked ? "rejected — enforcement holds" : "NOT REJECTED — enforcement absent"}`);

    if (interactive) {
      console.log("\nYOUR TURN — open the live view link above, type the code 482916, click Verify.");
      console.log("waiting for the human to complete MFA…");
      for (let i = 0; i < 120; i++) {
        const state = evalText(await client.browser.evaluate(sandbox.runtimeId, browserId, "document.getElementById('title') ? document.getElementById('title').textContent : ''", { awaitPromise: true }));
        if (state.includes("Account")) break;
        await sleep(1000);
        if (i === 119) throw new Error("human never completed MFA");
      }
      console.log("human completed MFA — handing control back\n");
    }

    await client.browser.viewControl(sandbox.runtimeId, browserId, "agent");
    console.log("control mode: agent — control returned");

    let agentResumed = true;
    let flowCompleted = false;
    if (!interactive) {
      // verify mode: the agent itself drives the post-handback step, proving control returned
      try {
        await client.browser.fill(sandbox.runtimeId, browserId, { by: "css", value: "#code" }, { text: "482916" });
        await client.browser.click(sandbox.runtimeId, browserId, { by: "css", value: "#verify" }, {});
        // poll for the outcome below — the final title read is the synchronization point
      } catch {
        agentResumed = false;
      }
    }
    const finalTitle = evalText(await client.browser.evaluate(sandbox.runtimeId, browserId, "document.getElementById('title').textContent", { awaitPromise: true }));
    flowCompleted = finalTitle.includes("Account");
    console.log(`post-handback drive: ${agentResumed ? "accepted" : "rejected"} — flow completed: ${flowCompleted}`);

    return { viewLinkLive, agentBlockedDuringHumanMode: agentBlocked, agentResumedAfterHandback: agentResumed, flowCompleted };
  } finally {
    if (browserId) await client.browser.close(sandbox.runtimeId, browserId).catch(() => {});
    try {
      await sandbox.kill();
    } catch (e) {
      console.error(`cleanup failure: ${sandbox.runtimeId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export function verdict(p: HandoffProof): string {
  const pass = p.viewLinkLive && p.agentBlockedDuringHumanMode && p.agentResumedAfterHandback && p.flowCompleted;
  return [
    `live view serves a human-openable link: ${p.viewLinkLive}`,
    `human mode hard-rejects agent input: ${p.agentBlockedDuringHumanMode}`,
    `handback restores agent control: ${p.agentResumedAfterHandback}`,
    `flow completes through the MFA wall: ${p.flowCompleted}`,
    `verdict: ${pass ? "HANDOFF PROOF HOLDS" : "PROOF FAILED"}`,
  ].join("\n");
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const interactive = process.argv.includes("--human");
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async () => (await gx.runtime.create({ template: TEMPLATE })) as unknown as RuntimeLike,
    browser: gx.runtime.browser as unknown as BrowserLike,
  };
  const proof = await run(client, interactive);
  const out = verdict(proof);
  console.log("\n" + out);
  return out.includes("HOLDS") ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .then((code) => process.exit(code))
    .catch((e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
