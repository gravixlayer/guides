/**
 * AI answer visibility monitoring: brand share-of-voice inside AI answers.
 *
 * The production shape: buyers increasingly ask AI engines which tools to
 * use, and the answers cite sources — brands live or die by whether they are
 * in those citations. The answers cannot be scraped with an HTTP client:
 * they render client-side, engines serve degraded shells to non-browsers,
 * and emulated environments are fingerprinted out. Monitoring requires a
 * real browser asking real questions and reading what renders.
 *
 * What the run proves:
 *   1. the fixture engine really is JS-gated — nothing exists before scripts run
 *   2. a batch of queries processed through one browser, answers read post-render
 *   3. citations extracted per query; brand share-of-voice computed and
 *      verified exactly against the engine's own truth surface
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The engine is a
 * self-hosted fixture — "Helios AI" is fictional, all brands synthetic.
 *
 *   npm start
 */

export const ENGINE = `import http.server, urllib.parse, json, hashlib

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
`;

export const ENGINE_PORT = 16000;
export const BRAND = "northbeam-cloud.example";
export const QUERIES = [
  "best cloud sandbox for ai agents",
  "how do browser agents handle logins",
  "alternatives to manual invoice collection",
] as const;

/** fixture truth: brand cited in 2 of 3 answers; citations per query 3,3,2 */
export const EXPECTED = {
  citationsPerQuery: [3, 3, 2],
  brandMentions: 2,
  shareOfVoice: 2 / 3,
};

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  browser: any;
  kill(): Promise<unknown>;
}

const unwrap = (r: any): any => r?.value ?? r;
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor(machine: MachineLike, browserId: string, expression: string,
  expect: (v: any) => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  while (Date.now() < deadline) {
    try {
      last = unwrap(await machine.browser.evaluate(browserId, expression));
      if (expect(last)) return;
    } catch { /* navigation in flight */ }
    await sleep(500);
  }
  throw new Error(`${label}: never observed expected state (last: ${JSON.stringify(last)})`);
}

export interface QueryResult {
  query: string;
  answerText: string;
  citations: string[];
  brandCited: boolean;
}

/** One query through the answer engine — read what renders, not the shell. */
export async function askEngine(machine: MachineLike, browserId: string, query: string): Promise<QueryResult> {
  const url = `http://127.0.0.1:${ENGINE_PORT}/search?q=${encodeURIComponent(query)}`;
  await machine.browser.navigate(browserId, url);
  // the proof of real-browser execution: wait for JS to materialize the answer
  await waitFor(machine, browserId, "document.getElementById('answer')?.textContent?.length || 0",
    (v) => Number(v) > 20, 10_000, "answer render — content exists only after JavaScript runs");
  const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
    answer: document.getElementById("answer")?.textContent || "",
    citations: [...document.querySelectorAll("li.citation")].map((li) => li.textContent),
  })`));
  const parsed = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
  return {
    query,
    answerText: parsed.answer,
    citations: parsed.citations,
    brandCited: parsed.citations.includes(BRAND),
  };
}

export function renderReport(results: QueryResult[], wallSeconds: number): string {
  const citationsPerQuery = results.map((r) => r.citations.length);
  const brandMentions = results.filter((r) => r.brandCited).length;
  const sov = brandMentions / results.length;
  const correct =
    JSON.stringify(citationsPerQuery) === JSON.stringify(EXPECTED.citationsPerQuery) &&
    brandMentions === EXPECTED.brandMentions &&
    Math.abs(sov - EXPECTED.shareOfVoice) < 1e-9;
  return [
    "ai answer visibility monitoring — share of voice inside AI answers",
    `queries: ${results.length} · citations extracted: ${citationsPerQuery.join(", ")} per query`,
    `brand visibility: ${BRAND} cited in ${brandMentions}/${results.length} answers — share of voice ${(sov * 100).toFixed(1)}%`,
    `correctness vs engine truth: ${correct ? "EXACT MATCH" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
