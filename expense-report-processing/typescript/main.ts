/**
 * Expense report processing: itemized reports through the portal, GL-validated,
 * threshold-routed — the ledger exact.
 *
 * The production shape: fourteen thousand expense reports a week at one
 * enterprise, each keyed line by line into a portal with no API. Amount-
 * thresholded routing decides what auto-approves and what goes to a manager;
 * miscategorized lines come back for rework. The shape here: three itemized
 * reports submitted through the portal — multi-line forms, category
 * dropdowns, amounts — the portal validates GL codes, computes totals, and
 * routes by the thousand-dollar threshold. Every ledger record exact.
 *
 * What the run proves:
 *   1. multi-line itemized entry through the browser — categories, amounts,
 *      memos per line, in one form interaction per report
 *   2. the portal's validation is real — GL codes enforced, amounts positive
 *   3. routing exact: under threshold auto-approved, over threshold manager
 *      review — the boundary included
 *   4. the ledger matches truth exactly — totals computed by the portal
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The portal is a
 * self-hosted fixture — all companies fictional.
 *
 *   npm start
 */

export const PORTAL = `import http.server, urllib.parse, json, hmac, hashlib, secrets, threading

# ExpenseHub — the employee expense portal. No API: itemized reports keyed
# through forms, GL-validated, threshold-routed. Auto-approved under the
# threshold, manager review above it — exactly the production shape.

SECRET = secrets.token_hex(16)

GL_CODES = {"TRAVEL", "MEALS", "LODGING", "SUPPLIES", "MILEAGE"}
THRESHOLD = 1000.0

ledger = {"reports": []}

def token_for(user):
    return hmac.new(SECRET.encode(), user.encode(), hashlib.sha256).hexdigest()[:32]

USERS = {"a.whitfield": token_for("a.whitfield")}

PAGE = """<!doctype html><html><body style="font-family:sans-serif;margin:40px">
<h2>ExpenseHub — New Report</h2>
<form method="POST" action="/submit">
<input type="hidden" name="token" value="{token}">
Report ID: <input id="report-id" name="report_id" size="12"><br><br>
<table>
<tr><th>Category</th><th>Amount</th><th>Memo</th></tr>
{rows}
</table><br>
<input id="submit-btn" type="submit" value="Submit report">
</form></body></html>"""

ROW = """<tr>
<td><select id="cat{i}" name="cat{i}">
<option value="">—</option>
<option>TRAVEL</option><option>MEALS</option><option>LODGING</option><option>SUPPLIES</option><option>MILEAGE</option>
</select></td>
<td><input id="amt{i}" name="amt{i}" size="8"></td>
<td><input id="memo{i}" name="memo{i}" size="20"></td>
</tr>"""

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        if self.path.startswith("/report"):
            token = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("token", [""])[0]
            if not hmac.compare_digest(token, USERS["a.whitfield"]):
                self.send_response(401); self.end_headers(); self.wfile.write(b"unauthorized"); return
            rows = "".join(ROW.format(i=i) for i in range(3))
            body = PAGE.format(token=token, rows=rows)
            self.send_response(200); self.end_headers(); self.wfile.write(body.encode())
        else:
            self.send_response(302); self.send_header("Location", "/report?token=" + USERS["a.whitfield"]); self.end_headers()

    def do_POST(self):
        if self.path != "/submit":
            self.send_response(404); self.end_headers(); return
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        data = urllib.parse.parse_qs(body)
        token = data.get("token", [""])[0]
        if not hmac.compare_digest(token, USERS["a.whitfield"]):
            self.send_response(401); self.end_headers(); self.wfile.write(b"unauthorized"); return
        report_id = data.get("report_id", [""])[0].strip()
        lines = []
        rejected = None
        for i in range(3):
            cat = data.get(f"cat{i}", [""])[0]
            amt = data.get(f"amt{i}", [""])[0].strip()
            memo = data.get(f"memo{i}", [""])[0].strip()
            if not cat and not amt:
                continue
            if cat not in GL_CODES:
                rejected = f"line {i}: invalid GL category"; break
            try:
                amount = round(float(amt), 2)
                if amount <= 0: raise ValueError
            except ValueError:
                rejected = f"line {i}: amount must be a positive number"; break
            if not memo:
                rejected = f"line {i}: memo required"; break
            lines.append({"category": cat, "amount": amount, "memo": memo})
        if not report_id:
            rejected = "report id required"
        if not lines and not rejected:
            rejected = "at least one line required"
        if rejected:
            self.send_response(200); self.end_headers()
            self.wfile.write(f"REJECTED: {rejected}".encode()); return
        total = round(sum(l["amount"] for l in lines), 2)
        routing = "auto-approved" if total < THRESHOLD else "manager-review"
        record = {"report_id": report_id, "lines": lines, "total": total, "routing": routing}
        ledger["reports"].append(record)
        with open("/tmp/exp/ledger.json", "w") as f:
            json.dump(ledger, f)
        self.send_response(200); self.end_headers()
        self.wfile.write(f"ACCEPTED {report_id} — total \${total:.2f} — {routing}".encode())

import os
os.makedirs("/tmp/exp", exist_ok=True)

def serve():
    srv = http.server.HTTPServer(("127.0.0.1", 8471), Portal)
    srv.serve_forever()

threading.Thread(target=serve, daemon=True).start()
import time
open("/tmp/exp/token", "w").write(USERS["a.whitfield"])
while True:
    time.sleep(3600)
`;

// three reports — one clearly under, one clearly over, one at the boundary
export const REPORTS = [
  {
    report_id: "EXP-3301",
    lines: [
      { category: "TRAVEL", amount: "412.50", memo: "client site airfare" },
      { category: "MEALS", amount: "86.20", memo: "team dinner" },
    ],
  },
  {
    report_id: "EXP-3302",
    lines: [
      { category: "LODGING", amount: "689.00", memo: "three nights Hilton" },
      { category: "TRAVEL", amount: "388.75", memo: "airfare" },
      { category: "MEALS", amount: "142.30", memo: "per diem" },
    ],
  },
  {
    report_id: "EXP-3303",
    lines: [
      { category: "SUPPLIES", amount: "999.99", memo: "ergonomic equipment" },
    ],
  },
] as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }

export function expectedTotals(): Array<{ report_id: string; total: number; routing: string }> {
  return REPORTS.map((r) => {
    const total = Math.round(r.lines.reduce((a, l) => a + parseFloat(l.amount), 0) * 100) / 100;
    return { report_id: r.report_id, total, routing: total < 1000 ? "auto-approved" : "manager-review" };
  });
}

export function verifyLedger(reports: Array<{ report_id: string; total: number; routing: string; lines: unknown[] }>): { exact: boolean; detail: string } {
  const expected = expectedTotals();
  if (reports.length !== expected.length) {
    return { exact: false, detail: `MISMATCH — ${reports.length}/${expected.length} reports in ledger` };
  }
  for (const e of expected) {
    const r = reports.find((x) => x.report_id === e.report_id);
    if (!r) return { exact: false, detail: `MISMATCH — ${e.report_id} missing` };
    if (Math.abs(r.total - e.total) > 0.005) return { exact: false, detail: `MISMATCH — ${e.report_id} total ${r.total} vs ${e.total}` };
    if (r.routing !== e.routing) return { exact: false, detail: `MISMATCH — ${e.report_id} routing ${r.routing} vs ${e.routing}` };
  }
  return { exact: true, detail: `EXACT — ${reports.length}/3 reports: totals and threshold routing match, boundary included` };
}

export function renderReport(reports: Array<{ report_id: string; total: number; routing: string }>, wallSeconds: number): string {
  const v = verifyLedger(reports as Array<{ report_id: string; total: number; routing: string; lines: unknown[] }>);
  const lines = reports.map((r) => `  ${r.report_id}: total $${r.total.toFixed(2)} — ${r.routing}`);
  return [
    "expense report processing — itemized entry, GL validation, threshold routing",
    ...lines,
    "threshold: under $1,000 auto-approved · at or over goes to manager review",
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
