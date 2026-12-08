/**
 * Compliance evidence capture: the audit-proof that lives behind no API.
 *
 * The production shape: SOC2 and ISO audits demand evidence — screenshots of
 * access-control listings, MFA enforcement, audit-log configuration — and
 * even integrated compliance platforms admit the gap: non-integrated tools
 * still force someone to log in and screenshot settings pages by hand, every
 * audit cycle, hundreds of hours per year. The capture shape: sign in as the
 * auditor, walk each evidence surface, extract the control state as
 * structured data, verify it exactly against what the console really shows.
 *
 * What the run proves:
 *   1. three evidence surfaces captured: user access, security config, audit logging
 *   2. control states extracted as structured data — audit-usable, not screenshots of screenshots
 *   3. exact verification: control states match fixture truth, including the
 *      one finding that matters — a pending MFA enrollment
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The console is a
 * self-hosted fixture — all data synthetic.
 *
 *   npm start
 */

export const CONSOLE = `import http.server, urllib.parse, hmac, hashlib

# A synthetic admin console — the kind of non-integrated internal tool that
# compliance teams screenshot manually for SOC2 evidence. Three evidence
# surfaces: user-access listing (who has admin), MFA enrollment status,
# and audit-log configuration. No API — the UI is the evidence.

SECRET = b"cec-fixture-key"

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user + "--" + sig

def verify(token):
    if "--" not in token: return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user if hmac.compare_digest(sig, expect) else None

ADMINS = [("maya@example.com", "mfa-enrolled"), ("owen@example.com", "mfa-enrolled"), ("priya@example.com", "mfa-pending")]

class Console(http.server.BaseHTTPRequestHandler):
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
            self.page("""<html><body><h1>AcmeOps Admin Console</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif route == "/admin/users":
            if not user:
                self.page("login required", 401); return
            rows = "".join("<tr class='user-row'><td class='email'>%s</td><td class='mfa'>%s</td></tr>" % (e, m) for e, m in ADMINS)
            self.page("""<html><body><h2>User Access — Admin Roles</h2>
<table id='users'>%s</table></body></html>""" % rows)
        elif route == "/admin/security":
            if not user:
                self.page("login required", 401); return
            self.page("""<html><body><h2>Security Configuration</h2>
<div class='control' data-control='mfa-required'><span class='state'>enforced</span></div>
<div class='control' data-control='session-timeout'><span class='state'>30 minutes</span></div>
<div class='control' data-control='password-policy'><span class='state'>14 chars, rotation 90d</span></div>
</body></html>""")
        elif route == "/admin/audit":
            if not user:
                self.page("login required", 401); return
            self.page("""<html><body><h2>Audit Logging</h2>
<div class='control' data-control='audit-enabled'><span class='state'>enabled</span></div>
<div class='control' data-control='log-retention'><span class='state'>365 days</span></div>
<div class='control' data-control='export-destination'><span class='state'>siem-primary</span></div>
</body></html>""")
        else:
            self.page("not found", 404)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if urllib.parse.urlparse(self.path).path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if user == "auditor@example.com" and pw == "audit-pass":
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/admin/users")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 22000), Console).serve_forever()
`;

export const PORTAL_PORT = 22000;

export const EXPECTED = {
  users: [
    { email: "maya@example.com", mfa: "mfa-enrolled" },
    { email: "owen@example.com", mfa: "mfa-enrolled" },
    { email: "priya@example.com", mfa: "mfa-pending" },
  ],
  controls: {
    "mfa-required": "enforced",
    "session-timeout": "30 minutes",
    "password-policy": "14 chars, rotation 90d",
    "audit-enabled": "enabled",
    "log-retention": "365 days",
    "export-destination": "siem-primary",
  } as Record<string, string>,
  mfaPendingCount: 1,
};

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

export async function readPage(machine: MachineLike, browserId: string, expression: string): Promise<any> {
  const raw = unwrap(await machine.browser.evaluate(browserId, expression));
  return JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
}

export interface EvidencePack {
  users: { email: string; mfa: string }[];
  controls: Record<string, string>;
  findings: string[];
}

/** Capture all three evidence surfaces as structured data. */
export async function captureEvidence(machine: MachineLike, browserId: string): Promise<EvidencePack> {
  const base = `http://127.0.0.1:${PORTAL_PORT}`;
  await machine.browser.navigate(browserId, `${base}/admin/users`);
  await waitFor(machine, browserId, "document.querySelectorAll('tr.user-row').length",
    (v) => Number(v) === 3, 10_000, "users surface");
  const users = await readPage(machine, browserId, `JSON.stringify(
    [...document.querySelectorAll("tr.user-row")].map((tr) => ({
      email: tr.querySelector(".email")?.textContent, mfa: tr.querySelector(".mfa")?.textContent,
    })))`);

  const controls: Record<string, string> = {};
  for (const surface of ["security", "audit"]) {
    await machine.browser.navigate(browserId, `${base}/admin/${surface}`);
    await waitFor(machine, browserId, "document.querySelectorAll('.control').length",
      (v) => Number(v) >= 2, 10_000, `${surface} surface`);
    const rows = await readPage(machine, browserId, `JSON.stringify(
      [...document.querySelectorAll(".control")].map((el) => ({
        control: el.dataset.control, state: el.querySelector(".state")?.textContent,
      })))`);
    for (const row of rows) controls[row.control] = row.state;
  }

  const findings = users.filter((u: any) => u.mfa !== "mfa-enrolled")
    .map((u: any) => `${u.email}: MFA enrollment pending`);
  return { users, controls, findings };
}

export function renderReport(pack: EvidencePack, wallSeconds: number): string {
  const usersCorrect = JSON.stringify(pack.users) === JSON.stringify(EXPECTED.users);
  const controlsCorrect = Object.entries(EXPECTED.controls).every(([k, v]) => pack.controls[k] === v);
  const correct = usersCorrect && controlsCorrect && pack.findings.length === EXPECTED.mfaPendingCount;
  return [
    "compliance evidence capture — control states as structured audit proof",
    `evidence surfaces: user access (${pack.users.length} users) · security config · audit logging`,
    `controls captured: ${Object.keys(pack.controls).length}`,
    ...Object.entries(pack.controls).map(([k, v]) => `  ${k}: ${v}`),
    `findings: ${pack.findings.join("; ") || "none"}`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
