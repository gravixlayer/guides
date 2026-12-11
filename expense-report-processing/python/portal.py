import http.server, urllib.parse, json, hmac, hashlib, secrets, threading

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
        self.wfile.write(f"ACCEPTED {report_id} — total ${total:.2f} — {routing}".encode())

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
