import http.server, urllib.parse, json

# Three synthetic carrier tracking portals — no APIs, lookup forms only.
# The realism that matters: each carrier uses DIFFERENT status vocabulary
# for the same logistics reality, and one shipment is in an exception state
# that needs human escalation. Normalization is the work.

CARRIERS = {
    "fastline": {
        "name": "Fastline Freight",
        "form_field": "pro_number",
        "shipments": {
            "FL-8842": {"status": "IN TRANSIT - LINEHAUL", "eta": "Dec 10", "location": "Kansas City, MO"},
            "FL-9107": {"status": "OUT FOR DELIVERY", "eta": "Dec 8", "location": "Denver, CO"},
        },
    },
    "blueroad": {
        "name": "Blue Road Carriers",
        "form_field": "ref",
        "shipments": {
            "BR-3320": {"status": "Picked up — en route", "eta": "Dec 11", "location": "Columbus, OH"},
            "BR-3455": {"status": "DELIVERY APPT REQUIRED", "eta": "Dec 9", "location": "Nashville, TN"},
        },
    },
    "summit": {
        "name": "Summit Logistics",
        "form_field": "tracking",
        "shipments": {
            "SL-7781": {"status": "At destination terminal", "eta": "Dec 9", "location": "Phoenix, AZ"},
            "SL-7802": {"status": "EXCEPTION: consignee unavailable", "eta": "held", "location": "Tucson, AZ"},
        },
    },
}

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def carrier_of(self):
        parts = urllib.parse.urlparse(self.path).path.strip("/").split("/")
        return parts[0] if parts and parts[0] in CARRIERS else None
    def do_GET(self):
        route = urllib.parse.urlparse(self.path).path
        carrier = self.carrier_of()
        if not carrier:
            self.page("not found", 404); return
        c = CARRIERS[carrier]
        if route == "/%s/track" % carrier:
            self.page("""<html><body><h1>%s — Track</h1>
<form method='GET' action='/%s/result'>
<input name='%s' id='tracking-input'/><button id='lookup' type='submit'>Track</button>
</form></body></html>""" % (c["name"], carrier, c["form_field"]))
        elif route == "/%s/result" % carrier:
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            sid = q.get(c["form_field"], [""])[0]
            if sid in c["shipments"]:
                s = c["shipments"][sid]
                self.page("""<html><body><div id='shipment-status'>
<span id='sid'>%s</span><span id='raw-status'>%s</span>
<span id='eta'>%s</span><span id='location'>%s</span>
</div></body></html>""" % (sid, s["status"], s["eta"], s["location"]))
            else:
                self.page("<html><body><div id='not-found'>no such shipment</div></body></html>")
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 20000), Portal).serve_forever()
