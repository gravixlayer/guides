import http.server, urllib.parse, json, threading

# Twelve synthetic company sites — a miniature web. The intelligence shape:
# each site leaks its stack in different places — generator meta tags, script
# src paths, header orderings, markup structure. Extraction requires reading
# rendered pages like a browser, and correlating signals across sites.

SITES = {
    "alpha-logistics.example": {"generator": "Nextcloud Pages", "scripts": ["/static/react-app.js"], "cta": "Get started", "stack": ["react", "vercel-style"]},
    "bravo-retail.example": {"generator": "Shoptimizer", "scripts": ["/static/jquery.min.js", "/static/shop-cart.js"], "cta": "Add to cart", "stack": ["jquery", "woocommerce-style"]},
    "charlie-fintech.example": {"generator": "Nextcloud Pages", "scripts": ["/static/react-app.js", "/static/analytics.js"], "cta": "Open account", "stack": ["react", "vercel-style"]},
    "delta-health.example": {"generator": "DrupalPress", "scripts": ["/static/drupal.js"], "cta": "Book appointment", "stack": ["php-legacy"]},
    "echo-manufacturing.example": {"generator": "DrupalPress", "scripts": ["/static/drupal.js", "/static/jquery.min.js"], "cta": "Request quote", "stack": ["php-legacy", "jquery"]},
    "foxtrot-saas.example": {"generator": "Nextcloud Pages", "scripts": ["/static/react-app.js"], "cta": "Start free trial", "stack": ["react", "vercel-style"]},
    "golf-education.example": {"generator": "MoodlePress", "scripts": ["/static/moodle.js"], "cta": "Enroll", "stack": ["php-legacy"]},
    "hotel-energy.example": {"generator": "StaticGen", "scripts": [], "cta": "Contact", "stack": ["static"]},
    "india-media.example": {"generator": "Shoptimizer", "scripts": ["/static/jquery.min.js"], "cta": "Subscribe", "stack": ["jquery"]},
    "juliet-insurance.example": {"generator": "DrupalPress", "scripts": ["/static/drupal.js"], "cta": "Get a quote", "stack": ["php-legacy"]},
    "kilo-automotive.example": {"generator": "Nextcloud Pages", "scripts": ["/static/react-app.js"], "cta": "Build yours", "stack": ["react", "vercel-style"]},
    "lima-realestate.example": {"generator": "Shoptimizer", "scripts": ["/static/jquery.min.js", "/static/listings.js"], "cta": "Search homes", "stack": ["jquery"]},
}

def page(host):
    s = SITES[host]
    scripts = "".join("<script src='%s'></script>" % src for src in s["scripts"])
    return """<html><head>
<meta name='generator' content='%s'/>
%s
</head><body>
<h1>%s</h1>
<button class='cta'>%s</button>
</body></html>""" % (s["generator"], scripts, host, s["cta"])

class Web(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        host = self.headers.get("Host", "").split(":")[0]
        if self.path == "/index.json" and host.startswith("127"):
            data = json.dumps(sorted(SITES.keys())).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.startswith("/site/"):
            site = self.path[len("/site/"):].strip("/")
            if site in SITES:
                body = page(site).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        if host in SITES:
            body = page(host).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

# one server, twelve virtual hosts — Host-header routing, exactly like the web
http.server.HTTPServer(("0.0.0.0", 17000), Web).serve_forever()
