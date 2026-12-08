/**
 * IT access provisioning: offboarding across the non-SCIM long tail.
 *
 * The production shape: identity platforms provision SCIM-integrated apps
 * automatically — but the long tail of internal tools has no SCIM, no API,
 * only an admin console. Offboarding becomes tickets and manual clicks, and
 * it fails often enough that ex-employees keep live access. The provisioning
 * shape: for each console, sign in as IT admin, deprovision the employee —
 * and then verify the only way that matters: the employee's own login must
 * now be denied. "Absent from the user list" is not proof; denied access is.
 *
 * What the run proves:
 *   1. three consoles, each with different admin structure and behavior —
 *      including one where correct end state is disabled, not deleted
 *   2. before: the employee's login works everywhere (baseline proven)
 *   3. after deprovisioning: the employee's login denied in all three
 *   4. exact verification — revoked everywhere, no stragglers
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The consoles are
 * a self-hosted fixture — all data synthetic.
 *
 *   npm start
 */

export const CONSOLES = `import http.server, urllib.parse, hmac, hashlib, json

# Three synthetic internal-tool admin consoles — the non-SCIM long tail.
# A departing employee must be deprovisioned from each. The realistic twist:
# two consoles support delete; the third only DISABLES in one step — and a
# disabled account there is the correct end state. Verification is not
# "absent from the list" — it is "credentials no longer work anywhere".

SECRET = b"iap-fixture-key"

CONSOLES = {
    "teamchat": {"name": "TeamChat Admin", "pw": "it-pass-1", "mode": "delete"},
    "crmplus": {"name": "CRMPlus Backoffice", "pw": "it-pass-2", "mode": "delete"},
    "legacyhr": {"name": "LegacyHR Portal", "pw": "it-pass-3", "mode": "disable"},
}

# the departing employee starts active in all three — fixture truth
EMPLOYEE = "departing@example.com"
STATE = {c: {"active": True} for c in CONSOLES}

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user + "--" + sig

def verify(token):
    if "--" not in token: return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:24]
    return user if hmac.compare_digest(sig, expect) else None

class Consoles(http.server.BaseHTTPRequestHandler):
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
    def console_of(self):
        parts = urllib.parse.urlparse(self.path).path.strip("/").split("/")
        return parts[0] if parts and parts[0] in CONSOLES else None
    def do_GET(self):
        route = urllib.parse.urlparse(self.path).path
        console = self.console_of()
        user = self.session()
        if not console:
            self.page("not found", 404); return
        if route == "/%s/login" % console:
            self.page("""<html><body><h1>%s</h1>
<form method='POST' action='/%s/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""" % (CONSOLES[console]["name"], console))
        elif route == "/%s/users" % console:
            if not user:
                self.page("login required", 401); return
            st = STATE[console]
            if st["active"]:
                action = "Delete user" if CONSOLES[console]["mode"] == "delete" else "Disable account"
                row = ("<tr class='emp-row'><td class='emp-email'>%s</td><td class='emp-state'>active</td>"
                       "<td><form method='POST' action='/%s/deprovision'>"
                       "<button id='deprovision' class='deprovision' type='submit'>%s</button></form></td></tr>"
                       % (EMPLOYEE, console, action))
            else:
                row = "" if CONSOLES[console]["mode"] == "delete" else "<tr class='emp-row'><td class='emp-email'>%s</td><td class='emp-state'>disabled</td><td></td></tr>" % EMPLOYEE
            self.page("""<html><body><h2>User management</h2>
<table id='users'>%s</table></body></html>""" % row)
        elif route == "/%s/state" % console:
            # verification surface: does the employee's access still work?
            st = STATE[console]
            self.page("<html><body><div id='access-state'>%s</div></body></html>" % ("active" if st["active"] else "revoked"))
        else:
            self.page("not found", 404)
    def do_POST(self):
        route = urllib.parse.urlparse(self.path).path
        console = self.console_of()
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if console and route == "/%s/login" % console:
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if user == "itadmin@example.com" and pw == CONSOLES[console]["pw"]:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/%s/users" % console)
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        elif console and route == "/%s/deprovision" % console:
            if not self.session():
                self.page("login required", 401); return
            STATE[console]["active"] = False
            self.send_response(302)
            self.send_header("Location", "/%s/users" % console)
            self.end_headers()
        elif console and route == "/%s/employee-login" % console:
            # the employee's own login — the ultimate truth of access
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if user == EMPLOYEE and STATE[console]["active"]:
                self.page("<html><body><div id='login-result'>granted</div></body></html>")
            else:
                self.page("<html><body><div id='login-result'>denied</div></body></html>", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 23000), Consoles).serve_forever()
`;

export const PORTAL_PORT = 23000;

export const APPS = [
  { id: "teamchat", password: "it-pass-1", endState: "deleted" },
  { id: "crmplus", password: "it-pass-2", endState: "deleted" },
  { id: "legacyhr", password: "it-pass-3", endState: "disabled" },
] as const;

export const EMPLOYEE = "departing@example.com";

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

/** The truth probe: attempt the employee's own login. "denied" is the only
 *  proof that access is actually revoked. */
export async function probeEmployeeAccess(machine: MachineLike, app: string): Promise<boolean> {
  // the script-file pattern — write once per machine
  await machine.file.write("/workspace/probe_access.py", [
    "import sys, urllib.request, urllib.error, urllib.parse",
    "app = sys.argv[1]",
    "data = urllib.parse.urlencode({'user': 'departing@example.com', 'password': 'anything'}).encode()",
    "req = urllib.request.Request('http://127.0.0.1:23000/%s/employee-login' % app, data=data)",
    "try:",
    "    r = urllib.request.urlopen(req)",
    "    print('granted' if 'granted' in r.read().decode() else 'denied')",
    "except urllib.error.HTTPError:",
    "    print('denied')",
    "except Exception as e:",
    "    print('error')",
  ].join("\n"));
  const result = await machine.runCmd("python3", { args: ["/workspace/probe_access.py", app], timeout: 15 });
  return result.stdout.trim() === "granted";
}

/** Deprovision the employee in one console: sign in as IT admin, click the
 *  console's deprovision action, wait for the end state. */
export async function deprovision(machine: MachineLike, app: typeof APPS[number]): Promise<string> {
  const { browserId } = await machine.browser.open({ headless: true });
  try {
    const base = `http://127.0.0.1:${PORTAL_PORT}/${app.id}`;
    await machine.browser.navigate(browserId, `${base}/login`);
    await waitFor(machine, browserId, "!!document.querySelector('#user')", (v) => v === true, 10_000, "login render");
    await machine.browser.fill(browserId, css("#user"), { text: "itadmin@example.com" });
    await machine.browser.fill(browserId, css("#password"), { text: app.password });
    await waitFor(machine, browserId, "document.querySelector('#password').value",
      (v) => v === app.password, 5_000, "fill settling");
    await machine.browser.click(browserId, css("#signin"));
    // settle the redirect: the users table must render before acting
    await waitFor(machine, browserId, "!!document.querySelector('.deprovision')",
      (v) => v === true, 10_000, "user table after login");
    await machine.browser.click(browserId, css("#deprovision"));
    // wait for end state: deleted = no row at all; disabled = disabled state
    const endExpr = app.endState === "disabled"
      ? "(document.querySelector('.emp-state')||{}).textContent === 'disabled'"
      : "document.querySelectorAll('.emp-row').length === 0";
    await waitFor(machine, browserId, endExpr, (v) => v === true, 10_000, `end state ${app.endState}`);
    return app.endState;
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }
}

export function renderReport(endStates: Record<string, string>, before: Record<string, boolean>,
  after: Record<string, boolean>, wallSeconds: number): string {
  const baselineOk = Object.values(before).every((v) => v === true);
  const revokedOk = Object.values(after).every((v) => v === false);
  const correct = baselineOk && revokedOk &&
    endStates.teamchat === "deleted" && endStates.crmplus === "deleted" && endStates.legacyhr === "disabled";
  return [
    "it access provisioning — deprovisioning proven by denied access, not absence",
    `baseline (before): employee login ${baselineOk ? "worked in all three consoles" : "BROKEN BASELINE"}`,
    ...Object.entries(endStates).map(([app, st]) => `  ${app}: ${st}`),
    `after: employee login ${revokedOk ? "denied in all three — access truly revoked" : "STILL GRANTED SOMEWHERE — offboarding failed"}`,
    `correctness: ${correct ? "VERIFIED — the only proof that matters: denied logins" : "FAILED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
