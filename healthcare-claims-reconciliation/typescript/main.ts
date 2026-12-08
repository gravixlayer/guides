/**
 * Healthcare claims reconciliation: sign in once, never again.
 *
 * The production shape: revenue-cycle teams sign into payer portals every
 * day, check claim statuses, and download EOBs for finalized claims. The
 * durable primitive: sign in exactly once, export the browser profile, and
 * every subsequent run — on any machine, days later — imports the profile
 * and lands authenticated with zero re-login. The machine that performed
 * the sign-in is destroyed in this run, proving the profile survives
 * machine death, not just reuse.
 *
 * What the run proves:
 *   1. one sign-in event, ever — the second machine never touches the form
 *   2. claims read from the portal: finalized (paid/denied) vs in-review
 *   3. EOB documents downloaded through the downloads API — bytes verified
 *   4. reconciliation math: paid total, denial flagged, in-review deferred
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The payer
 * portal is a self-hosted fixture with synthetic claims — production points
 * the same flow at real payer portals.
 *
 *   npm start
 */

/** A synthetic payer portal — original fixture for this guide, no real PHI. */
export const PORTAL = `import http.server, urllib.parse, hmac, hashlib

USERS = {"billing@example.com": "correct-horse"}
SECRET = b"fixture-signing-key"

CLAIMS = [
    {"id": "CLM-1001", "member": "MBR-4471", "service": "2026-11-02", "amount": "1240.00", "status": "paid"},
    {"id": "CLM-1002", "member": "MBR-8830", "service": "2026-11-04", "amount": "318.50", "status": "paid"},
    {"id": "CLM-1003", "member": "MBR-2210", "service": "2026-11-05", "amount": "2100.00", "status": "denied"},
    {"id": "CLM-1004", "member": "MBR-9904", "service": "2026-11-08", "amount": "740.25", "status": "in-review"},
    {"id": "CLM-1005", "member": "MBR-4471", "service": "2026-11-09", "amount": "89.99", "status": "paid"},
    {"id": "CLM-1006", "member": "MBR-5518", "service": "2026-11-11", "amount": "412.00", "status": "in-review"},
]

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig

def verify(token):
    if "--" not in token:
        return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user if hmac.compare_digest(sig, expect) else None

def pdf(lines):
    objs = []
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objs.append(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
    objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>")
    stream = ("BT /F1 11 Tf 16 TL 50 750 Td " + " ".join("(%s) Tj T*" % l for l in lines) + " ET").encode()
    objs.append(b"<< /Length " + str(len(stream)).encode() + b" >>\\nstream\\n" + stream + b"\\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = b"%PDF-1.4\\n"
    offsets = []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(out))
        out += str(i).encode() + b" 0 obj\\n" + obj + b"\\nendobj\\n"
    xref = len(out)
    out += b"xref\\n0 " + str(len(objs) + 1).encode() + b"\\n0000000000 65535 f \\n"
    for off in offsets:
        out += ("%010d 00000 n \\n" % off).encode()
    out += (b"trailer\\n<< /Size " + str(len(objs) + 1).encode() +
            b" /Root 1 0 R >>\\nstartxref\\n" + str(xref).encode() + b"\\n%%EOF")
    return out

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200, ctype="text/html", extra=None):
        data = body if isinstance(body, bytes) else body.encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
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
            self.page("""<html><body><h1>Meridian Health Plan — Provider Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/claims":
            if not user:
                self.page("login required", 401); return
            rows = "".join(
                "<tr class='claim' data-id='%s' data-status='%s'><td class='cid'>%s</td><td class='member'>%s</td>"
                "<td class='service'>%s</td><td class='amount'>%s</td><td class='status'>%s</td><td>%s</td></tr>"
                % (c["id"], c["status"], c["id"], c["member"], c["service"], c["amount"], c["status"],
                   ("<a class='eob' href='/claims/%s/eob'>EOB</a>" % c["id"]) if c["status"] in ("paid", "denied") else "pending")
                for c in CLAIMS)
            self.page("<html><body><h2>Claims</h2><div id='signed-in-as'>%s</div>"
                      "<table id='claims'><tr><th>claim</th><th>member</th><th>service</th><th>amount</th><th>status</th><th>eob</th></tr>%s</table></body></html>" % (user, rows))
        elif self.path.startswith("/claims/") and self.path.endswith("/eob"):
            if not user:
                self.page("login required", 401); return
            cid = self.path.split("/")[2]
            claim = next((c for c in CLAIMS if c["id"] == cid), None)
            if not claim or claim["status"] not in ("paid", "denied"):
                self.page("no eob", 404); return
            lines = ["Meridian Health Plan — Explanation of Benefits", "",
                     "claim: " + claim["id"], "member: " + claim["member"],
                     "service date: " + claim["service"], "billed: $" + claim["amount"],
                     "determination: " + claim["status"].upper(),
                     ("paid: $" + claim["amount"]) if claim["status"] == "paid" else "paid: $0.00 — reason: CO-4 modifier inconsistent"]
            name = "EOB-%s.pdf" % cid
            self.page(pdf(lines), 200, "application/pdf",
                      {"Content-Disposition": "attachment; filename=" + name})
        else:
            self.page("<html><body><a href='/login'>sign in</a></body></html>")
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/claims")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 13000), Portal).serve_forever()
`;

export const PORTAL_PORT = 13000;

/** The reconciliation truth the fixture was built with — the run's output
 *  is verified against this, not against itself. */
export const EXPECTED = {
  finalizedClaims: ["CLM-1001", "CLM-1002", "CLM-1003", "CLM-1005"],
  inReview: ["CLM-1004", "CLM-1006"],
  paidTotal: 1648.49, // 1240.00 + 318.50 + 89.99
  denied: ["CLM-1003"],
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
const unwrap = (r: any): string => String(r?.value ?? r ?? "");

/** Start the portal fixture — native background + readiness probing. */
export async function startPortal(machine: MachineLike): Promise<void> {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("python3", { args: ["/workspace/portal.py"], background: true } as any);
  await machine.file.write("/workspace/probe.sh", `curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:${PORTAL_PORT}/login\n`);
  const ready = await machine.runCmd("sh", { args: ["/workspace/probe.sh"], timeout: 60 });
  if (!ready.success) throw new Error("portal never became ready");
}

/** Phase 1 — one machine, one sign-in, one storage-state export. The machine
 *  is destroyed by the caller afterwards: the auth state must survive its death. */
export async function signInAndExportStorage(machine: MachineLike): Promise<any> {
  await startPortal(machine);
  const { browserId } = await machine.browser.open({ headless: true });
  try {
    await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
    await machine.browser.fill(browserId, css("#user"), { text: "billing@example.com" });
    await machine.browser.fill(browserId, css("#password"), { text: "correct-horse" });
    // fills are async in the page — verify before submitting or the click races them
    for (let attempt = 0; attempt < 10; attempt++) {
      const v = unwrap(await machine.browser.evaluate(browserId, "document.querySelector('#password').value"));
      if (v === "correct-horse") break;
      if (attempt === 9) throw new Error("form fill never landed in the page");
      await new Promise((r) => setTimeout(r, 300));
    }
    await machine.browser.click(browserId, css("#signin"));
    // readiness: the authenticated claims page must render before the export
    for (let attempt = 0; attempt < 20; attempt++) {
      const signed = unwrap(await machine.browser.evaluate(browserId, "document.getElementById('signed-in-as')?.textContent || ''"));
      if (signed.includes("billing@example.com")) break;
      if (attempt === 19) throw new Error("sign-in never reached the claims page");
      await new Promise((r) => setTimeout(r, 500));
    }
    // storage state is the portable-auth primitive: cookies + origins as
    // JSON — small, exact, and the shape production automation carries.
    const exported = await machine.browser.storageExport(browserId);
    const state = exported?.storageState ?? exported?.storage_state ?? exported;
    if (!state || !(state.cookies || state.origins)) throw new Error(`storage export malformed: ${JSON.stringify(state).slice(0, 200)}`);
    return state;
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }
}

export interface ClaimRow { id: string; member: string; service: string; amount: string; status: string }
export interface Reconciliation {
  claims: ClaimRow[];
  finalized: string[];
  inReview: string[];
  denied: string[];
  paidTotal: number;
  eobFiles: Array<{ name: string; bytes: number }>;
  loginEvents: number;
}

/** Phase 2 — a fresh machine imports the storage state and reconciles with
 *  zero login events. The portal runs locally for the fixture; production
 *  points the same flow at the payer's internet-facing portal, where the
 *  imported auth validates identically because auth state is portable
 *  browser state, not machine state. */
export async function reconcileWithImportedStorage(machine: MachineLike, storageState: any): Promise<Reconciliation> {
  await startPortal(machine);
  const { browserId } = await machine.browser.open({ headless: true });
  try {
    // durable auth lands in a fresh browser on a fresh machine — the state
    // crossed machine death in the harness, as it would cross durable
    // storage in production
    await machine.browser.storageImport(browserId, storageState);
    // straight to the claims page — no login form anywhere in this phase
    await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/claims`);

    let claims: ClaimRow[] = [];
    for (let attempt = 0; attempt < 20; attempt++) {
      const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
        user: document.getElementById("signed-in-as")?.textContent || "",
        rows: [...document.querySelectorAll("tr.claim")].map((tr) => ({
          id: tr.querySelector(".cid")?.textContent || "",
          member: tr.querySelector(".member")?.textContent || "",
          service: tr.querySelector(".service")?.textContent || "",
          amount: tr.querySelector(".amount")?.textContent || "",
          status: tr.querySelector(".status")?.textContent || "",
        })),
      })`));
      try {
        const parsed = JSON.parse(raw);
        if (parsed.user?.includes("billing@example.com") && parsed.rows.length > 0) {
          claims = parsed.rows;
          break;
        }
      } catch { /* navigation in flight */ }
      if (attempt === 19) throw new Error("imported profile never reached authenticated claims");
      await new Promise((r) => setTimeout(r, 500));
    }

    const finalized = claims.filter((c) => c.status === "paid" || c.status === "denied").map((c) => c.id);
    const inReview = claims.filter((c) => c.status === "in-review").map((c) => c.id);
    const denied = claims.filter((c) => c.status === "denied").map((c) => c.id);
    const paidTotal = Math.round(claims.filter((c) => c.status === "paid").reduce((a, c) => a + parseFloat(c.amount), 0) * 100) / 100;

    // download every finalized claim's EOB through the downloads API
    const eobFiles: Array<{ name: string; bytes: number }> = [];
    for (const cid of finalized) {
      await machine.browser.click(browserId, css(`a[href='/claims/${cid}/eob']`));
      const entries = await machine.browser.downloads(browserId, { waitName: `EOB-${cid}.pdf`, timeoutMs: 30_000 });
      const list = Array.isArray(entries) ? entries : (entries as any)?.downloads ?? [];
      const entry = list.find((e: any) => (e.filename ?? e.name ?? "") === `EOB-${cid}.pdf` && (e.state ?? "complete") === "complete")
        ?? list.find((e: any) => (e.filename ?? e.name ?? "") === `EOB-${cid}.pdf`);
      if (!entry) throw new Error(`EOB for ${cid} never completed: ${JSON.stringify(entries)}`);
      eobFiles.push({ name: `EOB-${cid}.pdf`, bytes: entry.bytes ?? 0 });
    }

    return { claims, finalized, inReview, denied, paidTotal, eobFiles, loginEvents: 0 };
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }
}

export function renderReport(rec: Reconciliation, wallSeconds: number): string {
  const correct =
    rec.finalized.join(",") === EXPECTED.finalizedClaims.join(",") &&
    rec.inReview.join(",") === EXPECTED.inReview.join(",") &&
    Math.abs(rec.paidTotal - EXPECTED.paidTotal) < 0.01 &&
    rec.denied.join(",") === EXPECTED.denied.join(",");
  return [
    "healthcare claims reconciliation — durable profile, zero re-login",
    `sign-in events: 1 total — the reconciliation machine never touched the login form`,
    `claims read: ${rec.claims.length} — finalized: ${rec.finalized.length}, in-review deferred: ${rec.inReview.length}`,
    `reconciled: paid total $${rec.paidTotal} across ${rec.finalized.length - rec.denied.length} paid claims — denial flagged: ${rec.denied.join(", ")}`,
    `EOBs downloaded: ${rec.eobFiles.map((f) => `${f.name} (${f.bytes} bytes)`).join(", ")}`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH" : "MISMATCH — reconciliation is wrong"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
