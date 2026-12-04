#!/usr/bin/env tsx
/**
 * Portal automation: claims, carriers, EHR — the browser pillar's money guide.
 *
 * The production shape: many legacy portals, each with its own sign-in and
 * multi-page forms, worked in parallel — one machine per portal, no shared
 * browser state. This guide runs three carrier portals simultaneously,
 * signs in, files a claim through each portal's form flow, and captures the
 * confirmation number each portal issues. The artifact: proof that three
 * claims were filed in the wall-clock time of one.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. Portals are
 * self-hosted fixtures — production points the same flow at real portals.
 *
 *   npm start
 */

/** A carrier-portal fixture: login → claim form → confirmation. Deliberately
 *  stateful and multi-step — the realistic shape of the real thing. */
export function portalFixture(carrier: string, port: number): string {
  return `import http.server, json, urllib.parse, uuid, html

CARRIER = ${JSON.stringify(carrier)}
SESSIONS = {}
CLAIMS = {}

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        if self.path == "/login":
            self.page(f"""<html><body><h1>{CARRIER} Carrier Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/claims/new" and self.authorized():
            self.page(f"""<html><body><h2>File a claim — {CARRIER}</h2>
<form method='POST' action='/claims/submit'>
<input name='policy' id='policy'/><input name='amount' id='amount'/>
<input name='description' id='description'/>
<button id='file-claim' type='submit'>File claim</button></form></body></html>""")
        elif self.path.startswith("/confirmations/") and self.authorized():
            cid = self.path.rsplit("/", 1)[-1]
            if cid in CLAIMS:
                self.page(f"<html><body><h2>Claim filed</h2><div id='confirmation-number'>{cid}</div><div id='carrier'>{CARRIER}</div></body></html>")
            else:
                self.page("not found", 404)
        else:
            self.page("<html><body>login required</body></html>", 401)
    def authorized(self):
        cookie = self.headers.get("Cookie", "")
        return any(s in cookie for s in SESSIONS)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            if form.get("user", [""])[0] == "adjuster" and form.get("password", [""])[0] == "correct-horse":
                token = uuid.uuid4().hex
                SESSIONS[token] = True
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}")
                self.send_header("Location", "/claims/new")
                self.end_headers()
            else:
                self.page("<html><body><div id='error'>bad credentials</div></body></html>", 403)
        elif self.path == "/claims/submit" and self.authorized():
            cid = uuid.uuid4().hex[:12].upper()
            CLAIMS[cid] = dict(form)
            self.send_response(302)
            self.send_header("Location", f"/confirmations/{cid}")
            self.end_headers()
        else:
            self.page("forbidden", 403)

http.server.HTTPServer(("127.0.0.1", ${port}), Portal).serve_forever()
`;
}

export const PORTAL_COUNT = 3;
export const CARRIERS = ["meridian", "aegis", "sentinel"];

export interface Args { portals: number }

export function parseArgs(argv: string[]): Args {
  const i = argv.indexOf("--portals");
  const n = i >= 0 ? Number.parseInt(argv[i + 1], 10) : PORTAL_COUNT;
  if (!Number.isFinite(n) || n < 1 || n > CARRIERS.length) throw new Error(`invalid --portals (1–${CARRIERS.length})`);
  return { portals: n };
}

export interface FiledClaim {
  carrier: string;
  confirmation: string;
  wallSeconds: number;
}

/** File one claim through one portal, in that portal's own machine. */
export async function fileClaim(machine: any, carrier: string, port: number): Promise<FiledClaim> {
  const started = Date.now();
  await machine.runCmd("sh", { args: ["-c", "mkdir -p /workspace/portal"], timeout: 15 });
  await machine.file.write("/workspace/portal/server.py", portalFixture(carrier, port));
  // verified pattern: native background execution + curl readiness probing
  await machine.runCmd("python3", { args: ["/workspace/portal/server.py"], background: true } as any);
  // the probe is a written script, not shell quoting — uniform across SDKs
  await machine.file.write("/workspace/probe.sh", `curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:${port}/login\n`);
  const ready = await machine.runCmd("sh", { args: ["/workspace/probe.sh"], timeout: 60 });
  if (!ready.success) throw new Error(`${carrier}: portal never became ready`);

  // the verified browser contract: open() -> browserId, then every action
  // carries the browserId — same shape as download-then-process
  const { browserId } = await machine.browser.open({ headless: true });
  try {
    // sign in — the agent drives the real form
    await machine.browser.navigate(browserId, `http://127.0.0.1:${port}/login`);
    await machine.browser.fill(browserId, { by: "css", value: "#user" }, { text: "adjuster" });
    await machine.browser.fill(browserId, { by: "css", value: "#password" }, { text: "correct-horse" });
    await machine.browser.click(browserId, { by: "css", value: "#signin" });
    await machine.browser.navigate(browserId, `http://127.0.0.1:${port}/claims/new`);

    // file the claim through the multi-field form
    await machine.browser.fill(browserId, { by: "css", value: "#policy" }, { text: `POL-${carrier.toUpperCase()}-4471` });
    await machine.browser.fill(browserId, { by: "css", value: "#amount" }, { text: "12800.00" });
    await machine.browser.fill(browserId, { by: "css", value: "#description" }, { text: "water damage — warehouse roof, section C" });
    await machine.browser.click(browserId, { by: "css", value: "#file-claim" });

    // capture the confirmation number the portal issued — poll for navigation
    // to the confirmation page: readiness probing, not fixed sleeps
    let confirmation = "";
    for (let attempt = 0; attempt < 20; attempt++) {
      const result = await machine.browser.evaluate(browserId, `document.getElementById("confirmation-number")?.textContent || ""`);
      confirmation = String(result?.value ?? result ?? "").trim();
      if (confirmation) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!confirmation) throw new Error(`${carrier}: no confirmation number — filing did not complete`);
    return { carrier, confirmation, wallSeconds: (Date.now() - started) / 1000 };
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }
}

export function renderReport(claims: FiledClaim[], wallSeconds: number): string {
  const lines = claims.map((c) => `  ${c.carrier}: confirmation ${c.confirmation}`);
  return [
    `claims filed: ${claims.length} portals in parallel`,
    ...lines,
    `wall-clock: ${wallSeconds.toFixed(1)}s — ${claims.length} portals in the time of one`,
  ].join("\n");
}
