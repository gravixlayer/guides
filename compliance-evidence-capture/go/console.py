import http.server, urllib.parse, hmac, hashlib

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
