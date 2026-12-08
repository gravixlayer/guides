/**
 * Web intelligence at scale: read the rendered web, correlate the signals.
 *
 * The production shape: revenue teams crawl the web to learn which companies
 * run which stacks, what they ship, and when they change. Lightweight HTTP
 * scrapers fail — modern sites materialize in JavaScript, and the meaningful
 * signals are in the rendered page: script sources, generator tags, markup
 * structure. The intelligence shape: batch a large domain list across
 * parallel browsers, extract per-site fingerprints from the rendered DOM,
 * correlate into a market map — verified exactly against fixture truth.
 *
 * What the run proves:
 *   1. twelve synthetic sites crawled through parallel browsers in one batch
 *   2. per-site stack fingerprints extracted from rendered markup
 *   3. market segmentation computed and verified exactly: which stacks
 *      dominate, how many sites per segment
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The sites are a
 * self-hosted fixture — all companies fictional.
 *
 *   npm start
 */

export const WEB = `import http.server, urllib.parse, json, threading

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
`;

export const WEB_PORT = 17000;

export const EXPECTED = {
  totalSites: 12,
  segments: { "react": 4, "php-legacy": 4, "jquery": 4, "static": 1 },
  dominant: "react",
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

export interface SiteFingerprint {
  host: string;
  generator: string;
  scriptSrcs: string[];
  cta: string;
  stack: string[];
}

/** Classify from rendered signals — the correlation logic under test. */
export function classify(generator: string, scriptSrcs: string[]): string[] {
  const stack: string[] = [];
  if (generator === "Nextcloud Pages" || scriptSrcs.some((s) => s.includes("react"))) stack.push("react");
  if (generator === "DrupalPress" || generator === "MoodlePress" || scriptSrcs.some((s) => s.includes("drupal") || s.includes("moodle"))) stack.push("php-legacy");
  if (scriptSrcs.some((s) => s.includes("jquery"))) stack.push("jquery");
  if (stack.length === 0) stack.push("static");
  return stack;
}

/** Crawl one site: resolve it through the Host-header fixture, read rendered DOM. */
export async function crawlSite(machine: MachineLike, browserId: string, host: string): Promise<SiteFingerprint> {
  // the fixture is one server with virtual hosts — navigate by IP, set Host via curl-style resolution
  // browsers cannot set Host headers directly; the fixture accepts /site/<host> as the honest equivalent
  await machine.browser.navigate(browserId, `http://127.0.0.1:${WEB_PORT}/site/${host}`);
  await waitFor(machine, browserId, "!!document.querySelector('button.cta')", (v) => v === true, 10_000, "render");
  const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
    generator: document.querySelector('meta[name=generator]')?.content || "",
    scriptSrcs: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
    cta: document.querySelector("button.cta")?.textContent || "",
  })`));
  const parsed = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
  return {
    host,
    generator: parsed.generator,
    scriptSrcs: parsed.scriptSrcs,
    cta: parsed.cta,
    stack: classify(parsed.generator, parsed.scriptSrcs),
  };
}

export function renderReport(sites: SiteFingerprint[], wallSeconds: number): string {
  const counts: Record<string, number> = {};
  for (const s of sites) for (const tag of s.stack) counts[tag] = (counts[tag] || 0) + 1;
  const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "none";
  const correct =
    sites.length === EXPECTED.totalSites &&
    counts["react"] === EXPECTED.segments.react &&
    counts["php-legacy"] === EXPECTED.segments["php-legacy"] &&
    counts["jquery"] === EXPECTED.segments.jquery &&
    counts["static"] === EXPECTED.segments.static;
  return [
    "web intelligence at scale — rendered-web extraction, exact verification",
    `sites crawled: ${sites.length} — fingerprints from rendered markup, not raw HTML`,
    `market segments: react ${counts["react"] || 0} · php-legacy ${counts["php-legacy"] || 0} · jquery ${counts["jquery"] || 0} · static ${counts["static"] || 0}`,
    `dominant stack: ${dominant}`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
