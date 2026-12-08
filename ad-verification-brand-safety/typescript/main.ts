/**
 * Ad verification and brand safety: see what real users actually see.
 *
 * The production shape: advertisers lose billions to fraud and brand-safety
 * violations, and verification cannot be done with HTTP clients — publishers
 * and bad actors serve clean sanitized pages to anything that looks like a
 * bot, while real browsers get the actual ad content, including violations.
 * Emulated environments are fingerprinted out. Verification requires real
 * browsers rendering real pages and reading what materializes.
 *
 * What the run proves:
 *   1. control: a plain HTTP client is served the clean shell — the
 *      production-documented evasion, reproduced
 *   2. a real browser sees the actual ads materialize via JavaScript
 *   3. brand-safety analysis: northbeam-cloud.example appears adjacent to
 *      violating content in exactly one placement — verified against truth
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The publisher is
 * a self-hosted fixture — all advertisers fictional.
 *
 *   npm start
 */

export const PUBLISHER = `import http.server, urllib.parse, json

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
`;

export const PORTAL_PORT = 21000;
export const BRAND = "northbeam-cloud.example";

/** fixture truth: 3 ads, 2 for the brand, 1 of those adjacent to violating content */
export const EXPECTED = {
  totalAds: 3,
  brandPlacements: 2,
  brandViolations: 1,
  violatingAdId: "ad-3",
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

export interface AdPlacement {
  adId: string;
  advertiser: string;
  adjacent: string;
}

export interface VerificationResult {
  placements: AdPlacement[];
  brandPlacements: number;
  violations: AdPlacement[];
}

/** Render the page like a user and read the ads that actually materialize. */
export async function verifyPlacements(machine: MachineLike, browserId: string): Promise<VerificationResult> {
  await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/article`);
  // ads exist only after the integrity-gated fetch + render completes
  await waitFor(machine, browserId, "document.querySelectorAll('.ad-slot').length",
    (v) => Number(v) > 0, 10_000, "ad materialization — content exists only in a real browser");
  const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify(
    [...document.querySelectorAll(".ad-slot")].map((el) => ({
      adId: el.dataset.adId, advertiser: el.dataset.advertiser, adjacent: el.dataset.adjacent,
    }))
  )`));
  const placements: AdPlacement[] = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
  const brandPlacements = placements.filter((p) => p.advertiser === BRAND);
  return {
    placements,
    brandPlacements: brandPlacements.length,
    violations: brandPlacements.filter((p) => p.adjacent === "violating-content"),
  };
}

export function renderReport(result: VerificationResult, shellClean: boolean, wallSeconds: number): string {
  const correct =
    result.placements.length === EXPECTED.totalAds &&
    result.brandPlacements === EXPECTED.brandPlacements &&
    result.violations.length === EXPECTED.brandViolations &&
    result.violations[0]?.adId === EXPECTED.violatingAdId &&
    shellClean;
  return [
    "ad verification & brand safety — what real users actually see",
    `control (plain HTTP client): ${shellClean ? "served the clean shell — evasion reproduced" : "SAW THE ADS — fixture broken"}`,
    `placements materialized in the browser: ${result.placements.length}`,
    ...result.placements.map((p) => `  ${p.adId}: ${p.advertiser} adjacent-to=${p.adjacent}`),
    `brand safety: ${BRAND} in ${result.brandPlacements} placements, ${result.violations.length} violation(s) — ${result.violations.map((v) => v.adId).join(", ")}`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
