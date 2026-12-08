/**
 * Embedded browser agents: a product that gives every user their own agent.
 *
 * The production shape: products embed browser agents as a feature — a user
 * connects an account, and the product spins up a browser session on their
 * behalf, streams the live view into the product UI, performs the work, and
 * tears everything down. Every user is isolated: their own machine, their
 * own browser, their own credentials — fleet-shaped, on-demand, ephemeral.
 *
 * What the run proves:
 *   1. three concurrent "end users" — each with their own machine and browser
 *   2. live-view availability per session — the embedding UX primitive
 *   3. per-user account data extracted correctly and isolated exactly:
 *      maya sees maya's plan, never owen's
 *   4. full teardown — nothing persists after the work
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The portal is a
 * self-hosted fixture — "Northwind Accounts" is fictional.
 *
 *   npm start
 */

export const PORTAL = `import http.server, urllib.parse, hmac, hashlib, json

SECRET = b"eba-fixture-key"
USERS = {
    "maya@example.com": ("maya-pass", {"plan": "growth", "seats": 12, "renewal": "2027-01-15", "mrr": 480}),
    "owen@example.com": ("owen-pass", {"plan": "starter", "seats": 3, "renewal": "2026-12-20", "mrr": 90}),
    "priya@example.com": ("priya-pass", {"plan": "scale", "seats": 40, "renewal": "2027-03-01", "mrr": 2100}),
}

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user + "--" + sig

def verify(token):
    if "--" not in token: return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user if hmac.compare_digest(sig, expect) else None

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200, extra=None):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)
    def session(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return verify(urllib.parse.unquote(part[len("session="):]))
        return None
    def do_GET(self):
        route = urllib.parse.urlparse(self.path).path
        user = self.session()
        if route == "/login":
            self.page("""<html><body><h1>Northwind Accounts</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif route == "/account":
            if not user:
                self.page("login required", 401); return
            plan, seats, renewal, mrr = (v for v in USERS[user][1].values())
            self.page("""<html><body>
<div id='signed-in-as'>%s</div>
<div id='plan'>%s</div><div id='seats'>%s</div>
<div id='renewal'>%s</div><div id='mrr'>%s</div>
</body></html>""" % (user, plan, seats, renewal, mrr))
        else:
            self.page("not found", 404)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if urllib.parse.urlparse(self.path).path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if user in USERS and USERS[user][0] == pw:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/account")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 18000), Portal).serve_forever()
`;

export const PORTAL_PORT = 18000;

export const USERS = [
  { email: "maya@example.com", password: "maya-pass", plan: "growth", seats: "12", mrr: "480" },
  { email: "owen@example.com", password: "owen-pass", plan: "starter", seats: "3", mrr: "90" },
  { email: "priya@example.com", password: "priya-pass", plan: "scale", seats: "40", mrr: "2100" },
] as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  browser: any;
  kill(): Promise<unknown>;
}

const css = (value: string) => ({ by: "css" as const, value });
const unwrap = (r: any): any => r?.value ?? r;
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor(machine: MachineLike, browserId: string, expression: string,
  expect: (v: any) => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  while (Date.now() < deadline) {
    try {
      last = unwrap(await machine.browser.evaluate(browserId, expression));
      if (expect(last)) return;
    } catch { /* navigation in flight */ }
    await sleep(500);
  }
  throw new Error(`${label}: never observed expected state (last: ${JSON.stringify(last)})`);
}

export interface AgentResult {
  user: string;
  plan: string;
  seats: string;
  mrr: string;
  liveView: string;
  isolationCorrect: boolean;
}

/** One embedded-agent session: the user's own machine signs in as them and
 *  reads their account. Isolation is structural — separate machines. */
export async function runUserAgent(machine: MachineLike, user: typeof USERS[number], watchUrl: string): Promise<AgentResult> {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/login`], timeout: 60 });
  if (!ready.success) throw new Error("portal never became ready");

  const opened = await machine.browser.open({ headless: true });
  const browserId = opened.browserId;
  // the live view: minted per browser session by the product backend
  // (role 'watch' = view-only), rendered into the product UI for the end user
  let liveView = watchUrl || "";
  try {
    await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
    // mint after navigation — browser-internal start pages cannot be captured
    try {
      const view = await machine.browser.view(browserId, { role: "watch" });
      liveView = view?.watchUrl || view?.browserUrl || "";
    } catch (err: any) {
      console.error(`live-view mint failed for ${user.email}: ${err?.message?.slice(0, 120) || err}`);
    }
    await waitFor(machine, browserId, "!!document.querySelector('#user')", (v) => v === true, 10_000, "login render");
    await machine.browser.fill(browserId, css("#user"), { text: user.email });
    await machine.browser.fill(browserId, css("#password"), { text: user.password });
    await waitFor(machine, browserId, "document.querySelector('#password').value",
      (v) => v === user.password, 5_000, "fill settling");
    await machine.browser.click(browserId, css("#signin"));
    await waitFor(machine, browserId, "(document.getElementById('mrr')||{}).textContent || ''",
      (v) => /^\d+$/.test(String(v)), 10_000, "account render");
    const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
      who: document.getElementById("signed-in-as")?.textContent || "",
      plan: document.getElementById("plan")?.textContent || "",
      seats: document.getElementById("seats")?.textContent || "",
      mrr: document.getElementById("mrr")?.textContent || "",
    })`));
    const parsed = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
    return {
      user: user.email,
      plan: parsed.plan, seats: parsed.seats, mrr: parsed.mrr,
      liveView: String(liveView),
      isolationCorrect: parsed.who === user.email && parsed.plan === user.plan
        && parsed.seats === user.seats && parsed.mrr === user.mrr,
    };
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }
}

export function renderReport(results: AgentResult[], wallSeconds: number): string {
  const allCorrect = results.every((r) => r.isolationCorrect);
  const liveViews = results.filter((r) => r.liveView.length > 0).length;
  return [
    "embedded browser agents — one machine per user, live view, full isolation",
    `concurrent users: ${results.length} — each on their own machine`,
    `live-view urls: ${liveViews}/${results.length} sessions`,
    ...results.map((r) => `  ${r.user}: ${r.plan} · ${r.seats} seats · $${r.mrr} mrr — ${r.isolationCorrect ? "correct" : "ISOLATION VIOLATION"}`),
    `correctness: ${allCorrect ? "EXACT — every user saw exactly their own data" : "FAILED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
