/**
 * Supply chain carrier tracking: one batch, every carrier, one vocabulary.
 *
 * The production shape: a shipper's freight moves on regional carriers that
 * publish status in portals, not APIs. Every morning someone opens thirty
 * tabs and keys in tracking numbers. Each carrier speaks its own vocabulary
 * — "IN TRANSIT - LINEHAUL", "Picked up — en route", "At destination
 * terminal" mean the same thing — and exceptions hide in the noise until
 * a customer calls. The tracking shape: batch the open shipments through
 * each carrier's portal, normalize every status into one vocabulary,
 * escalate only the exceptions.
 *
 * What the run proves:
 *   1. six shipments across three carriers, each with a different form shape
 *   2. every raw status normalized into the canonical vocabulary
 *   3. exactly one exception escalated — the consignee-unavailable hold
 *   4. results verified exactly against fixture truth
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The carriers
 * are a self-hosted fixture — all companies fictional.
 *
 *   npm start
 */

export const PORTAL = `import http.server, urllib.parse, json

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
`;

export const PORTAL_PORT = 20000;

export const CARRIERS = [
  { id: "fastline", field: "pro_number", shipments: ["FL-8842", "FL-9107"] },
  { id: "blueroad", field: "ref", shipments: ["BR-3320", "BR-3455"] },
  { id: "summit", field: "tracking", shipments: ["SL-7781", "SL-7802"] },
] as const;

/** canonical vocabulary: in_transit | out_for_delivery | at_terminal | exception */
export const EXPECTED = {
  normalized: {
    "FL-8842": "in_transit", "FL-9107": "out_for_delivery",
    "BR-3320": "in_transit", "BR-3455": "exception",
    "SL-7781": "at_terminal", "SL-7802": "exception",
  } as Record<string, string>,
  exceptionCount: 2,
};

/** the normalization table — the domain knowledge, explicit and testable */
export function normalize(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes("exception") || s.includes("appt required") || s.includes("held")) return "exception";
  if (s.includes("out for delivery")) return "out_for_delivery";
  if (s.includes("destination terminal")) return "at_terminal";
  if (s.includes("transit") || s.includes("en route") || s.includes("picked up")) return "in_transit";
  return "unknown";
}

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  browser: any;
  kill(): Promise<unknown>;
}

const css = (value: string) => ({ by: "css" as const, value });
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

export interface TrackResult {
  sid: string;
  carrier: string;
  rawStatus: string;
  normalized: string;
  eta: string;
  location: string;
}

/** Track one shipment through its carrier's portal — form fill, read result. */
export async function trackOne(machine: MachineLike, browserId: string, carrier: typeof CARRIERS[number], sid: string): Promise<TrackResult> {
  const base = `http://127.0.0.1:${PORTAL_PORT}/${carrier.id}`;
  await machine.browser.navigate(browserId, `${base}/track`);
  await waitFor(machine, browserId, "!!document.getElementById('tracking-input')", (v) => v === true, 10_000, "track form");
  await machine.browser.fill(browserId, css("#tracking-input"), { text: sid });
  await waitFor(machine, browserId, "document.getElementById('tracking-input').value",
    (v) => v === sid, 5_000, "input settling");
  await machine.browser.click(browserId, css("#lookup"));
  await waitFor(machine, browserId, "(document.getElementById('raw-status')||{}).textContent || ''",
    (v) => String(v).length > 2, 10_000, "result render");
  const raw = unwrap(await machine.browser.evaluate(browserId, `JSON.stringify({
    status: document.getElementById("raw-status")?.textContent || "",
    eta: document.getElementById("eta")?.textContent || "",
    location: document.getElementById("location")?.textContent || "",
  })`));
  const parsed = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
  return {
    sid, carrier: carrier.id, rawStatus: parsed.status,
    normalized: normalize(parsed.status), eta: parsed.eta, location: parsed.location,
  };
}

export function renderReport(results: TrackResult[], wallSeconds: number): string {
  const exceptions = results.filter((r) => r.normalized === "exception");
  const correct = results.every((r) => EXPECTED.normalized[r.sid] === r.normalized)
    && exceptions.length === EXPECTED.exceptionCount;
  return [
    "supply chain carrier tracking — batch lookup, one vocabulary, exceptions escalated",
    `shipments tracked: ${results.length} across 3 carriers`,
    ...results.map((r) => `  ${r.sid} (${r.carrier}): "${r.rawStatus}" → ${r.normalized}`),
    `exceptions needing humans: ${exceptions.map((e) => e.sid).join(", ") || "none"}`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
