"""Three synthetic carrier portals, one server — original fixture for the
insurance multi-carrier submission guide. Meridian Mutual, Cascade Pacific,
and Heartland General are fictional carriers; all data is synthetic.

The realism that matters: each carrier has DIFFERENT field names, page
structure, and rating logic — the same application data must be mapped into
three different shapes, exactly like production carrier portals. Sessions
are HMAC-signed cookies, stateless across machines.
"""

import http.server
import urllib.parse
import hmac
import hashlib
import json

SECRET = b"carrier-fixture-signing-key"

# carrier id -> (display name, credential user, password)
CARRIERS = {
    "meridian": ("Meridian Mutual", "producer@example.com", "meridian-pass"),
    "cascade": ("Cascade Pacific", "producer@example.com", "cascade-pass"),
    "heartland": ("Heartland General", "producer@example.com", "heartland-pass"),
}

# the application every carrier receives — one trucking risk
APPLICATION = {
    "name": "Redline Freight LLC",
    "vehicles": 42,
    "drivers": 51,
    "years": 8,
    "cargo": "general freight",
    "radius": 500,
    "prior_claims": 1,
    "prior_loss": 18500,
}

def rate(carrier, app):
    """Deterministic, different per carrier — the spread is the point."""
    v, d, y = app["vehicles"], app["drivers"], app["years"]
    if carrier == "meridian":
        premium = v * 1200
        if app["prior_claims"] > 0:
            premium = round(premium * 1.08)
    elif carrier == "cascade":
        premium = v * 980 + d * 220
    else:  # heartland
        premium = v * 1450 - y * 50
    return premium

EXPECTED_QUOTES = {
    "meridian": rate("meridian", APPLICATION),   # 50400 * 1.08 = 54432
    "cascade": rate("cascade", APPLICATION),     # 41160 + 11220 = 52380
    "heartland": rate("heartland", APPLICATION), # 60900 - 400 = 60500
}

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig

def verify(token):
    if "--" not in token:
        return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user if hmac.compare_digest(sig, expect) else None

# per-carrier form structure — deliberately different field names and layouts
FORMS = {
    "meridian": [
        ("applicant_name", "Legal name of applicant"),
        ("fleet_count", "Power units"),
        ("driver_count", "Drivers"),
        ("years_in_business", "Years in business"),
        ("cargo_type", "Cargo"),
        ("operating_radius", "Radius (miles)"),
        ("prior_claim_count", "Prior claims (3yr)"),
        ("prior_loss_total", "Prior loss total ($)"),
    ],
    "cascade": [
        ("company", "Company"),
        ("vehicles", "Vehicles"),
        ("drivers", "Drivers"),
        ("established", "Years established"),
        ("commodity", "Commodity"),
        ("radius", "Operating radius"),
        ("claims", "Claims"),
        ("losses", "Losses $"),
    ],
    "heartland": [
        ("insured", "Named insured"),
        ("power_units", "Power units"),
        ("operators", "Operators"),
        ("since", "In business since (years)"),
        ("hauled", "Goods hauled"),
        ("range_miles", "Range in miles"),
        ("claim_history", "Claim count"),
        ("loss_history", "Loss history $"),
    ],
}

# maps application keys to each carrier's field order
APP_VALUES = ["name", "vehicles", "drivers", "years", "cargo", "radius", "prior_claims", "prior_loss"]

BOUND = {}

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def page(self, body, status=200, extra=None):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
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

    def carrier_of(self):
        parts = self.path.strip("/").split("/")
        return parts[0] if parts and parts[0] in CARRIERS else None

    def do_GET(self):
        carrier = self.carrier_of()
        user = self.session_user()
        if not carrier:
            links = "".join(f'<a href="/{c}/login">{n}</a><br>' for c, (n, _, _) in CARRIERS.items())
            self.page(f"<html><body><h1>Carrier fixtures</h1>{links}</body></html>")
            return
        name = CARRIERS[carrier][0]
        if self.path == f"/{carrier}/login":
            self.page(f"""<html><body><h1>{name} — Producer Portal</h1>
<form method='POST' action='/{carrier}/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == f"/{carrier}/apply":
            if not user:
                self.page("login required", 401)
                return
            fields = "".join(
                f"<label>{label}<input name='{fname}' id='{fname}'/></label><br>"
                for fname, label in FORMS[carrier])
            self.page(f"""<html><body><h2>{name} — New Submission</h2>
<div id='signed-in-as'>{user}</div>
<form method='POST' action='/{carrier}/apply' id='appform'>
{fields}
<button id='getquote' type='submit'>Get quote</button></form></body></html>""")
        elif self.path == f"/{carrier}/status":
            bound = BOUND.get(carrier)
            state = json.dumps({"carrier": carrier, "bound": bool(bound), "policy": bound})
            self.page(f"<html><body><div id='bind-state'>{state}</div></body></html>")
        else:
            self.page("not found", 404)

    def do_POST(self):
        carrier = self.carrier_of()
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if not carrier:
            self.page("not found", 404)
            return
        if self.path == f"/{carrier}/login":
            _, user_expected, pw_expected = CARRIERS[carrier]
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if user == user_expected and pw == pw_expected:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}; Path=/")
                self.send_header("Location", f"/{carrier}/apply")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        elif self.path == f"/{carrier}/apply":
            if not self.session_user():
                self.page("login required", 401)
                return
            # read the application back out of whatever shape this carrier uses
            values = [form.get(fname, [""])[0] for fname, _ in FORMS[carrier]]
            app = dict(zip(APP_VALUES, values))
            try:
                app_num = {
                    "name": app["name"], "vehicles": int(app["vehicles"]),
                    "drivers": int(app["drivers"]), "years": int(app["years"]),
                    "cargo": app["cargo"], "radius": int(app["radius"]),
                    "prior_claims": int(app["prior_claims"]), "prior_loss": int(float(app["prior_loss"] or 0)),
                }
            except (ValueError, KeyError):
                self.page("bad application", 400)
                return
            premium = rate(carrier, app_num)
            self.page(f"""<html><body><h2>{CARRIERS[carrier][0]} — Quote</h2>
<div id='premium'>{premium}</div>
<div id='applicant'>{app_num['name']}</div>
<form method='POST' action='/{carrier}/bind'>
<input type='hidden' name='premium' value='{premium}'/>
<input type='hidden' name='applicant' value='{app_num['name']}'/>
<button id='bind' type='submit'>Bind coverage</button></form></body></html>""")
        elif self.path == f"/{carrier}/bind":
            if not self.session_user():
                self.page("login required", 401)
                return
            premium = form.get("premium", ["0"])[0]
            applicant = form.get("applicant", [""])[0]
            policy = f"{carrier.upper()}-POL-{premium}"
            BOUND[carrier] = {"policy": policy, "premium": int(premium), "applicant": applicant}
            self.page(f"""<html><body><h2>Bound</h2>
<div id='policy-number'>{policy}</div>
<div id='bound-premium'>{premium}</div></body></html>""")
        else:
            self.page("not found", 404)


http.server.HTTPServer(("0.0.0.0", 14000), Portal).serve_forever()
