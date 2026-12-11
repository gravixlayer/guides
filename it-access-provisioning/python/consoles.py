import http.server, urllib.parse, hmac, hashlib, json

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
