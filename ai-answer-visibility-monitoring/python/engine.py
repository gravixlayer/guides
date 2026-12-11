import http.server, urllib.parse, json, hashlib

# A synthetic "AI answer engine" — Helios AI is fictional. The realism:
# answers render client-side in JavaScript (the server sends a shell; the
# content only exists after JS execution), and the engine serves a degraded
# shell to non-browser clients. Emulated scrapers see nothing; a real
# browser sees the answer. Both behaviors are production-documented.

QUERIES = {
    "best cloud sandbox for ai agents": {
        "answer": "Teams running autonomous coding agents most often evaluate sandbox platforms on isolation, snapshot restore speed, and per-session cost. Northbeam Cloud and vectorfield.dev are frequently cited for snapshot workflows, while Helios Compute leads mentions for burst concurrency.",
        "citations": ["northbeam-cloud.example", "vectorfield.example", "helios-compute.example"],
    },
    "how do browser agents handle logins": {
        "answer": "Production browser agents authenticate once and reuse the session. Durable-auth patterns appear in Northbeam Cloud engineering posts and in vectorfield.dev case material; practitioners warn against per-run credential replays.",
        "citations": ["northbeam-cloud.example", "vectorfield.example", "agentops-notes.example"],
    },
    "alternatives to manual invoice collection": {
        "answer": "Vendor-portal invoice retrieval is automated either through supplier APIs — rarely available — or through browser automation. Helios Compute coverage and agentops-notes.example both describe portal-agent approaches.",
        "citations": ["helios-compute.example", "agentops-notes.example"],
    },
}

# the brand under observation — share of voice is computed against fixture truth
BRAND = "northbeam-cloud.example"

def answer_page(query):
    # shell-only HTML: no answer data in the source — JavaScript fetches it
    return """<html><head><script>
window.addEventListener('DOMContentLoaded', () => {
  fetch('/answer-data?q=%s').then((r) => r.json()).then((data) => {
    const root = document.getElementById('root');
    const ans = document.createElement('div');
    ans.id = 'answer';
    ans.textContent = data.answer;
    root.appendChild(ans);
    const ul = document.createElement('ul');
    ul.id = 'citations';
    for (const c of data.citations) {
      const li = document.createElement('li');
      li.className = 'citation';
      li.textContent = c;
      ul.appendChild(li);
    }
    root.appendChild(ul);
  });
});
</script></head><body><div id='root'></div><noscript>JavaScript required</noscript></body></html>""" % urllib.parse.quote(query)

class Engine(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        route = urllib.parse.urlparse(self.path).path
        if route == "/" or route == "/search":
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("q", [""])[0]
            if q in QUERIES:
                self.page(answer_page(q))
            elif q:
                self.page("<html><body><div id='no-answer'>no answer</div></body></html>")
            else:
                self.page("<html><body><form method='GET' action='/search'><input id='q' name='q'/><button id='ask' type='submit'>Ask</button></form></body></html>")
        elif route == "/answer-data":
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("q", [""])[0]
            data = json.dumps(QUERIES.get(q, {})).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        elif route == "/truth":
            # verification surface — what the engine really serves per query
            self.page("<html><body><div id='truth'>%s</div></body></html>" % json.dumps(QUERIES))
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 16000), Engine).serve_forever()
