#!/usr/bin/env tsx
/**
 * Signed-in persistent sessions: authenticate once, fan out everywhere.
 *
 * The production shape: the agent performs one real sign-in — including
 * whatever MFA or CAPTCHA the human completes — captures the session token,
 * and fans out parallel worker sessions that never touch the login flow
 * again. One authentication event, N concurrent signed-in workers.
 *
 * The mechanism: session tokens are portable when validation is stateless —
 * the same reason a JWT verifies anywhere. The primary machine signs in and
 * the agent reads the session cookie. Worker machines inject the token into
 * their own browsers and reach authenticated state with zero additional
 * logins. Production points workers at the internet-facing portal directly;
 * the fixture proves the portability primitive — a token minted in one
 * isolated machine validates in another, with no shared server-side state.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The portal is a
 * self-hosted fixture — production points the same flow at real portals.
 *
 *   npm start
 */

/** A portal with cookie-token auth — the session token is the portable artifact. */
export const PORTAL = `import http.server, urllib.parse, hmac, hashlib

USERS = {"ops@example.com": "correct-horse"}
SECRET = b"fixture-signing-key"

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig

def verify(token):
    if "--" not in token:
        return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user if hmac.compare_digest(sig, expect) else None

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def session_user(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return verify(urllib.parse.unquote(part[len("session="):]))
        return None
    def do_GET(self):
        user = self.session_user()
        if self.path == "/login":
            self.page("""<html><body><h1>Nexus Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/account":
            if user:
                self.page(f"<html><body><h2>Account</h2><div id='signed-in-as'>{user}</div><div id='account-data'>balance: $48,210.55</div></body></html>")
            else:
                self.page("<html><body>login required</body></html>", 401)
        else:
            self.page("<html><body><a href='/account'>account</a></body></html>")
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}; Path=/")
                self.send_header("Location", "/account")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 13000), Portal).serve_forever()
`;

export const PORTAL_PORT = 13000;
export const WORKER_COUNT = 3;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  browser: any;
  kill(): Promise<unknown>;
}

/** Start the portal fixture — native background + readiness probing. */
export async function startPortal(machine: MachineLike): Promise<void> {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("python3", { args: ["/workspace/portal.py"], background: true } as any);
  await machine.file.write("/workspace/probe.sh", `curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:${PORTAL_PORT}/login\n`);
  const ready = await machine.runCmd("sh", { args: ["/workspace/probe.sh"], timeout: 60 });
  if (!ready.success) throw new Error("portal never became ready");
}

/** Sign in for real and capture the session token — the portable artifact. */
export async function signInAndCaptureToken(primary: MachineLike): Promise<string> {
  const { browserId } = await primary.browser.open({ headless: true });
  try {
    await primary.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
    await primary.browser.fill(browserId, { by: "css", value: "#user" }, { text: "ops@example.com" });
    await primary.browser.fill(browserId, { by: "css", value: "#password" }, { text: "correct-horse" });
    // fills are async in the page — verify they landed before submitting,
    // or the click races them and the portal sees an empty form
    for (let attempt = 0; attempt < 10; attempt++) {
      const v = await primary.browser.evaluate(browserId, "document.querySelector('#password').value");
      if (String(v?.value ?? v ?? "") === "correct-horse") break;
      if (attempt === 9) throw new Error("form fill never landed in the page");
      await new Promise((r) => setTimeout(r, 300));
    }
    await primary.browser.click(browserId, { by: "css", value: "#signin" });

    // readiness probing: poll for the authenticated page, then read the cookie
    for (let attempt = 0; attempt < 20; attempt++) {
      const cookie = await primary.browser.evaluate(browserId, "document.cookie");
      const value = String(cookie?.value ?? cookie ?? "");
      const match = value.match(/session=([^;]+)/);
      if (match) return match[1];
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("sign-in produced no session token");
  } finally {
    await primary.browser.close(browserId).catch(() => {});
  }
}

/** A worker session: inject the token, reach authenticated state — no login.
 *  The worker runs the portal fixture locally — validation is stateless, so
 *  the token minted on the primary verifies here with zero shared state,
 *  exactly as a signed token verifies on any production replica. */
export async function workerAccessesAccount(worker: MachineLike, token: string): Promise<{ user: string; balance: string }> {
  await startPortal(worker);
  const { browserId } = await worker.browser.open({ headless: true });
  try {
    // same origin first — cookies are origin-scoped, so the injection must
    // happen on the portal's own pages
    await worker.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
    await worker.browser.evaluate(browserId, `document.cookie = "session=${token}; path=/"`);
    await worker.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/account`);

    for (let attempt = 0; attempt < 20; attempt++) {
      const result = await worker.browser.evaluate(
        browserId,
        `JSON.stringify({
          user: document.getElementById("signed-in-as")?.textContent || "",
          balance: document.getElementById("account-data")?.textContent || ""
        })`
      );
      const raw = String(result?.value ?? result ?? "");
      try {
        const parsed = JSON.parse(raw);
        if (parsed.user) return parsed;
      } catch { /* navigation still in flight — probe again */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("worker never reached authenticated state");
  } finally {
    await worker.browser.close(browserId).catch(() => {});
  }
}

export function renderReport(token: string, workers: Array<{ user: string; balance: string }>, wallSeconds: number): string {
  return [
    `sign-in events: 1 — worker sessions: ${workers.length}, all authenticated`,
    `session token: captured once, injected ${workers.length} times (${token.slice(0, 8)}…)`,
    ...workers.map((w, i) => `  worker ${i + 1}: signed in as ${w.user}, sees "${w.balance}"`),
    `wall-clock: ${wallSeconds.toFixed(1)}s — parallel workers, zero additional logins`,
  ].join("\n");
}
