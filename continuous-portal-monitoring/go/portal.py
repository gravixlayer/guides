import http.server, urllib.parse, hmac, hashlib, time, json

USERS = {"dispatcher@example.com": "watch-closely"}
SECRET = b"monitor-fixture-key"
IDLE_EXPIRY_S = 20  # sessions idle longer than this are dead — the legacy-portal behavior

STARTED = time.time()

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig + "--" + str(time.time())

def verify(token):
    parts = token.split("--")
    if len(parts) != 3:
        return None
    user, sig, stamp = parts
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expect):
        return None
    if time.time() - float(stamp) > IDLE_EXPIRY_S:
        return "EXPIRED"
    return user

def shipments():
    """Deterministic time-based transitions — the same for every observer."""
    t = time.time() - STARTED
    states = {}
    # SHP-101 advances every 25s: pickup -> linehaul -> hub -> delivered
    stages = ["at pickup", "linehaul", "at hub", "delivered"]
    states["SHP-101"] = stages[min(int(t // 25), 3)]
    # SHP-102 slower: every 40s, two stages
    stages2 = ["awaiting docs", "customs cleared", "out for delivery"]
    states["SHP-102"] = stages2[min(int(t // 40), 2)]
    # SHP-103 static control
    states["SHP-103"] = "held at origin"
    return states

class Portal(http.server.BaseHTTPRequestHandler):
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
    def renew(self, user):
        sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
        return urllib.parse.quote(user + "--" + sig + "--" + str(time.time()), safe="")
    def do_GET(self):
        user = self.session()
        if self.path == "/login":
            self.page("""<html><body><h1>Meridian Freight — Tracking Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/dashboard":
            if user is None or user == "EXPIRED":
                self.page("login required", 401); return
            rows = "".join("<tr class='shipment' data-id='%s'><td class='sid'>%s</td><td class='status'>%s</td></tr>"
                           % (sid, sid, st) for sid, st in sorted(shipments().items()))
            renew = self.renew(user)
            self.page("<html><body><div id='signed-in-as'>%s</div><table id='board'>%s</table></body></html>" % (user, rows),
                      200, {"Set-Cookie": "session=%s; Path=/" % renew})
        elif self.path == "/session-info":
            if user is None or user == "EXPIRED":
                self.page("login required", 401); return
            cookie = self.headers.get("Cookie", "")
            stamp = [p.strip()[len("session="):] for p in cookie.split(";") if p.strip().startswith("session=")][0]
            issued = float(urllib.parse.unquote(stamp).split("--")[2])
            self.page("<html><body><div id='session-age'>%.1f</div></html>" % (time.time() - issued))
        else:
            self.page("not found", 404)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
                token = urllib.parse.quote(user + "--" + sig + "--" + str(time.time()), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", "session=%s; Path=/" % token)
                self.send_header("Location", "/dashboard")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 15000), Portal).serve_forever()
