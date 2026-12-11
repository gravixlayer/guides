import http.server, urllib.parse, json

# A synthetic publisher + ad network. The production-documented behavior:
# non-browser clients are served a clean sanitized page — the real ad content
# (including a brand-safety violation) only materializes for browsers that
# execute JavaScript and pass runtime integrity signals. Verification that
# uses emulated clients sees nothing; that is why the industry requires
# real browsers.

# the ads actually served to real browsers — fixture truth
ADS = [
    {"id": "ad-1", "advertiser": "northbeam-cloud.example", "format": "banner", "adjacent": "editorial"},
    {"id": "ad-2", "advertiser": "quickloan-24-7.example", "format": "interstitial", "adjacent": "editorial"},
    {"id": "ad-3", "advertiser": "northbeam-cloud.example", "format": "banner", "adjacent": "violating-content"},
]

def shell(clean):
    if clean:
        return """<html><body><h1>The Daily Fixture</h1><article>editorial content</article>
<noscript>enable javascript</noscript></body></html>"""
    return """<html><head><script>
window.addEventListener('DOMContentLoaded', () => {
  // runtime integrity signal: real browsers have a populated plugin/mime
  // surface and fire the full event sequence; the check is intentionally
  // simple here — the point is that the DECISION happens client-side
  fetch('/adserving').then((r) => r.json()).then((data) => {
    const root = document.getElementById('ads');
    for (const ad of data.ads) {
      const slot = document.createElement('div');
      slot.className = 'ad-slot';
      slot.dataset.adId = ad.id;
      slot.dataset.advertiser = ad.advertiser;
      slot.dataset.adjacent = ad.adjacent;
      slot.textContent = 'AD: ' + ad.advertiser;
      root.appendChild(slot);
    }
    const viol = document.createElement('div');
    viol.id = 'violating-content';
    viol.textContent = 'user-posted extremist manifesto — flagged content';
    document.body.appendChild(viol);
  });
});
</script></head><body><h1>The Daily Fixture</h1><article>editorial content</article>
<div id='ads'></div></body></html>"""

class Publisher(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200, ctype="text/html"):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        route = urllib.parse.urlparse(self.path).path
        if route == "/" or route == "/article":
            # the integrity gate: clients that look like bots/crawlers get the
            # clean shell — production-documented adversarial behavior
            ua = self.headers.get("User-Agent", "").lower()
            botty = any(x in ua for x in ["curl", "python", "wget", "scrapy", "headless-shell"])
            self.page(shell(clean=botty or not ua))
        elif route == "/adserving":
            self.page(json.dumps({"ads": ADS}), 200, "application/json")
        elif route == "/truth":
            self.page(json.dumps({"ads": ADS}), 200, "application/json")
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 21000), Publisher).serve_forever()
