/**
 * Continuous portal monitoring: the session outlives the portal's idle expiry.
 *
 * The production shape: legacy portals — referral networks, carrier tracking
 * boards, government systems — publish events only inside authenticated
 * sessions and invalidate idle sessions aggressively. Operations teams keep
 * browsers open all day, clicking periodically just to stay signed in. The
 * monitoring shape: sign in once, then poll on a cadence shorter than the
 * portal's idle expiry — every transition captured, zero re-logins, the
 * session provably continuous for the whole watch.
 *
 * What the run proves:
 *   1. the fixture portal really does expire idle sessions — a control
 *      session that goes idle is dead at the end of the run
 *   2. the monitored session, polling on cadence, never sees a 401 and
 *      never logs in again
 *   3. every status transition captured in order — monitoring continuity,
 *      not just survival
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The portal is a
 * self-hosted fixture — "Meridian Freight" is fictional.
 *
 *   npm start
 */

export const PORTAL = `import http.server, urllib.parse, hmac, hashlib, time, json

USERS = {"dispatcher@example.com": "watch-closely"}
SECRET = b"monitor-fixture-key"
IDLE_EXPIRY_S = 20  # sessions idle longer than this are dead — the legacy-portal behavior

STARTED = time.time()

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig + "--" + str(time.time())

def verify(token):
    parts = token.split("--")
    if len(parts) != 3:
        return None
    user, sig, stamp = parts
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expect):
        return None
    if time.time() - float(stamp) > IDLE_EXPIRY_S:
        return "EXPIRED"
    return user

def shipments():
    """Deterministic time-based transitions — the same for every observer."""
    t = time.time() - STARTED
    states = {}
    # SHP-101 advances every 25s: pickup -> linehaul -> hub -> delivered
    stages = ["at pickup", "linehaul", "at hub", "delivered"]
    states["SHP-101"] = stages[min(int(t // 25), 3)]
    # SHP-102 slower: every 40s, two stages
    stages2 = ["awaiting docs", "customs cleared", "out for delivery"]
    states["SHP-102"] = stages2[min(int(t // 40), 2)]
    # SHP-103 static control
    states["SHP-103"] = "held at origin"
    return states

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
    def renew(self, user):
        sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
        return urllib.parse.quote(user + "--" + sig + "--" + str(time.time()), safe="")
    def do_GET(self):
        user = self.session()
        if self.path == "/login":
            self.page("""<html><body><h1>Meridian Freight — Tracking Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/dashboard":
            if user is None or user == "EXPIRED":
                self.page("login required", 401); return
            rows = "".join("<tr class='shipment' data-id='%s'><td class='sid'>%s</td><td class='status'>%s</td></tr>"
                           % (sid, sid, st) for sid, st in sorted(shipments().items()))
            renew = self.renew(user)
            self.page("<html><body><div id='signed-in-as'>%s</div><table id='board'>%s</table></body></html>" % (user, rows),
                      200, {"Set-Cookie": "session=%s; Path=/" % renew})
        elif self.path == "/session-info":
            if user is None or user == "EXPIRED":
                self.page("login required", 401); return
            cookie = self.headers.get("Cookie", "")
            stamp = [p.strip()[len("session="):] for p in cookie.split(";") if p.strip().startswith("session=")][0]
            issued = float(urllib.parse.unquote(stamp).split("--")[2])
            self.page("<html><body><div id='session-age'>%.1f</div></html>" % (time.time() - issued))
        else:
            self.page("not found", 404)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
                token = urllib.parse.quote(user + "--" + sig + "--" + str(time.time()), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/dashboard")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 15000), Portal).serve_forever()
`;

export const PORTAL_PORT = 15000;
export const IDLE_EXPIRY_S = 20;
/** cadence must be safely shorter than the idle expiry — the whole lesson */
export const POLL_MS = 6_000;
export const WATCH_MS = 78_000; // long enough for SHP-101 to reach "at hub" and the control to die twice over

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

export async function bootstrapPortal(machine: MachineLike): Promise<void> {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/login`], timeout: 60 });
  if (!ready.success) throw new Error("portal never became ready");
}

export async function signIn(machine: MachineLike, browserId: string): Promise<void> {
  await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
  await waitFor(machine, browserId, "!!document.querySelector('#user')", (v) => v === true, 10_000, "login render");
  await machine.browser.fill(browserId, css("#user"), { text: "dispatcher@example.com" });
  await machine.browser.fill(browserId, css("#password"), { text: "watch-closely" });
  await waitFor(machine, browserId, "document.querySelector('#password').value",
    (v) => v === "watch-closely", 5_000, "fill settling");
  await machine.browser.click(browserId, css("#signin"));
  await waitFor(machine, browserId, "(document.getElementById('signed-in-as')||{}).textContent || ''",
    (v) => v === "dispatcher@example.com", 10_000, "sign-in reaching dashboard");
}

export interface Transition { sid: string; status: string; at: number }
export interface WatchResult {
  transitions: Transition[];
  unauthorizedCount: number;
  reLoginCount: number;
  finalAgeSeconds: number;
  controlDied: boolean;
}

/** The monitor: poll the dashboard on cadence for the watch window. Every
 *  poll is session activity — the cadence IS the keep-alive, which is the
 *  honest production shape: monitoring and keep-alive are the same act. */
export async function watch(machine: MachineLike, browserId: string, watchMs: number): Promise<WatchResult> {
  const seen = new Map<string, string>();
  const transitions: Transition[] = [];
  let unauthorizedCount = 0;
  let reLoginCount = 0;
  const started = Date.now();

  while (Date.now() - started < watchMs) {
    await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/dashboard`);
    let parsed: any = null;
    try {
      const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
        authed: !!document.getElementById("signed-in-as"),
        rows: [...document.querySelectorAll("tr.shipment")].map((tr) => ({
          sid: tr.querySelector(".sid")?.textContent || "",
          status: tr.querySelector(".status")?.textContent || "",
        })),
      })`));
      parsed = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
    } catch { /* navigation in flight — next poll retries */ }
    if (!parsed || !parsed.authed) {
      unauthorizedCount++;
      // the honest response to a lapse is loud failure or one re-login — never silent
      await signIn(machine, browserId);
      reLoginCount++;
    } else {
      for (const row of parsed.rows) {
        if (seen.get(row.sid) !== row.status) {
          if (seen.has(row.sid)) transitions.push({ sid: row.sid, status: row.status, at: Date.now() - started });
          seen.set(row.sid, row.status);
        }
      }
    }
    await sleep(POLL_MS);
  }

  // final proof: the session's own age — older than the idle expiry many times over
  await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/session-info`);
  const age = Number(unwrap(await machine.browser.evaluate(browserId, "document.getElementById('session-age')?.textContent || '0'"))) || 0;
  return { transitions, unauthorizedCount, reLoginCount, finalAgeSeconds: age, controlDied: false };
}

/** Capture the control session's cookie right after sign-in — the probe of
 *  its death happens later, against the server directly. */
export async function captureSessionCookie(machine: MachineLike, browserId: string): Promise<string> {
  const cookie = String(unwrap(await machine.browser.evaluate(browserId, "document.cookie")) || "");
  const match = cookie.match(/session=([^;]+)/);
  if (!match) throw new Error("no session cookie after sign-in");
  return match[1];
}

/** The control probe, self-validating, transported through Python — curl's
 *  flag/quoting behavior through the exec layer proved unreliable; Python's
 *  urllib is deterministic. Replays the captured token (must be rejected)
 *  and performs a fresh sign-in (must succeed) — both must agree. */
export async function controlIdleDeath(machine: MachineLike, cookie: string): Promise<boolean> {
  const probeScript = [
    "import sys, urllib.request, urllib.error, urllib.parse",
    "cookie = sys.argv[1]",
    "def get(path, cookie=None):",
    "    req = urllib.request.Request('http://127.0.0.1:15000' + path)",
    "    if cookie: req.add_header('Cookie', 'session=' + cookie)",
    "    try:",
    "        r = urllib.request.urlopen(req)",
    "        return r.status, r.read().decode()",
    "    except urllib.error.HTTPError as e:",
    "        return e.code, e.read().decode()",
    "st, body = get('/dashboard', cookie)",
    "dead = st == 401",
    "data = urllib.parse.urlencode({'user': 'dispatcher@example.com', 'password': 'watch-closely'}).encode()",
    "class NoRedirect(urllib.request.HTTPRedirectHandler):",
    "    def redirect_request(self, *a): return None",
    "opener = urllib.request.build_opener(NoRedirect)",
    "try:",
    "    opener.open(urllib.request.Request('http://127.0.0.1:15000/login', data=data))",
    "    fresh = False",
    "except urllib.error.HTTPError as e:",
    "    fresh = e.code == 302",
    "print('PROBE dead=%s fresh=%s replaystatus=%s' % (dead, fresh, st))",
  ].join("\n");
  await machine.file.write("/workspace/probe.py", probeScript);
  const probe = await machine.runCmd("python3", { args: ["/workspace/probe.py", cookie], timeout: 20 });
  const line = probe.stdout.trim();
  if (!line.includes("dead=True") || !line.includes("fresh=True")) {
    console.error(`control probe detail: ${line || "(empty)"} stderr=${probe.stderr.slice(0, 120)}`);
  }
  return line.includes("dead=True") && line.includes("fresh=True");
}

export function renderReport(result: WatchResult, wallSeconds: number): string {
  const s101 = result.transitions.filter((t) => t.sid === "SHP-101").map((t) => t.status);
  const continuous = result.unauthorizedCount === 0 && result.reLoginCount === 0;
  const correct = continuous && s101.length >= 2 && result.controlDied;
  return [
    "continuous portal monitoring — one session, every transition, zero re-logins",
    `watch: ${(wallSeconds).toFixed(0)}s at ${POLL_MS / 1000}s cadence — portal idle expiry ${IDLE_EXPIRY_S}s`,
    `session continuity: ${unauthorized(result)}`,
    `transitions captured: ${result.transitions.map((t) => `${t.sid}→${t.status}`).join(", ") || "none"}`,
    `control session (idle): ${result.controlDied ? "dead as expected — the portal's expiry is real" : "STILL ALIVE — fixture broken"}`,
    `correctness: ${correct ? "VERIFIED — continuous monitoring with zero lapses" : "FAILED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
function unauthorized(r: WatchResult): string {
  return r.unauthorizedCount === 0 && r.reLoginCount === 0
    ? "continuous — zero 401s, zero re-logins"
    : `${r.unauthorizedCount} lapses, ${r.reLoginCount} re-logins — NOT continuous`;
}
