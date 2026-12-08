import http.server, urllib.parse, hmac, hashlib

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
    objs.append(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = b"%PDF-1.4\n"
    offsets = []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(out))
        out += str(i).encode() + b" 0 obj\n" + obj + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 " + str(len(objs) + 1).encode() + b"\n0000000000 65535 f \n"
    for off in offsets:
        out += ("%010d 00000 n \n" % off).encode()
    out += (b"trailer\n<< /Size " + str(len(objs) + 1).encode() +
            b" /Root 1 0 R >>\nstartxref\n" + str(xref).encode() + b"\n%%EOF")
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
