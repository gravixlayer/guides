#!/usr/bin/env tsx
/**
 * Download-then-process in one machine — end-to-end.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. Everything else is
 * provisioned by this program, inside one runtime:
 *
 *   1. a synthetic vendor portal (Python stdlib, no dependencies) is written
 *      into the sandbox and started on localhost
 *   2. a browser signs in and downloads three CSV reports
 *   3. the files land in the same machine — no transfer, no second system
 *   4. the same machine parses them into one summary dataset
 *   5. artifacts come back: results/summary.json plus the raw downloads
 *
 * The runtime is destroyed on every path, including failure.
 *
 *   export GRAVIXLAYER_API_KEY=...
 *   npm install && npm start
 */
import { mkdir, writeFile } from "node:fs/promises";
import { GravixLayer, type Runtime } from "gravixlayer";

const TEMPLATE = "browser-small";
const PORTAL_URL = "http://127.0.0.1:8080";
export const REPORTS = ["report-1.csv", "report-2.csv", "report-3.csv"] as const;
const DOWNLOAD_TIMEOUT_MS = 30_000;

const css = (value: string) => ({ by: "css" as const, value });

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Application-level synchronization: poll an in-page expression until it
 *  yields `expected`, or fail with the last observed value. Browser actions
 *  report settlement, but the correctness of a step is the page's state —
 *  confirm outcomes rather than assuming them. */
export async function waitFor(
  sandbox: Runtime,
  browserId: string,
  expression: string,
  expected: unknown,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    last = (await sandbox.browser.evaluate(browserId, expression)).value;
    if (last === expected) return;
    await sleep(250);
  }
  throw new Error(`${label}: no ${JSON.stringify(expected)} within ${timeoutMs}ms (last: ${JSON.stringify(last)})`);
}

/** The synthetic vendor portal: a login form, a reports page, and three CSV
 *  downloads generated from 120 seeded invoices. Original code for this guide. */
export const PORTAL = `import http.server, csv, io, random
random.seed(42)
ROWS = [["invoice_id","vendor","amount","status"]]
for i in range(1, 121):
    ROWS.append([f"INV-{1000+i}", random.choice(["acme-supplies","northwind","globex"]),
                 round(random.uniform(50, 5000), 2), random.choice(["paid","pending","overdue"])])
def csv_bytes(n):
    buf = io.StringIO(); w = csv.writer(buf)
    for r in ROWS[:1] + ROWS[(n-1)*40+1:n*40+1]: w.writerow(r)
    return buf.getvalue().encode()
LOGIN = b"""<html><body><h1>Vendor Portal</h1><form method=post action=/reports>
<input id=email name=email placeholder=email><input id=pw type=password name=pw placeholder=password>
<button id=signin type=submit>Sign in</button></form></body></html>"""
REPORTS = ("<html><body><h1>Reports</h1>" + "".join(
    f'<a class=dl href=/download/report-{n}.csv>report-{n}.csv</a><br>' for n in (1,2,3)) + "</body></html>").encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/download/report-"):
            n = int(self.path.split("-")[1][0]); body = csv_bytes(n)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv")
            self.send_header("Content-Disposition", f"attachment; filename=report-{n}.csv")
        elif self.path == "/reports": self.send_response(200); body = REPORTS
        else: self.send_response(200); body = LOGIN
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 8080), H).serve_forever()
`;

/** The analysis stage: stdlib Python over the exact files the browser
 *  downloaded, passed as arguments — no directory scanning, no guessing. */
export const ANALYZER = `import csv, json, sys
rows = []
for path in sys.argv[1:]:
    with open(path, newline="") as f:
        rows.extend(csv.DictReader(f))
out = {"invoices": len(rows), "total_amount": round(sum(float(r["amount"]) for r in rows), 2),
       "by_status": {}, "by_vendor": {}}
for r in rows:
    out["by_status"][r["status"]] = out["by_status"].get(r["status"], 0) + 1
    out["by_vendor"][r["vendor"]] = round(out["by_vendor"].get(r["vendor"], 0) + float(r["amount"]), 2)
print(json.dumps(out, indent=2, sort_keys=True))
`;

/** Start the portal as a background process and block until it answers. */
export async function startPortal(sandbox: Runtime): Promise<void> {
  await sandbox.file.write("/workspace/portal.py", PORTAL);
  await sandbox.runCmd("python3", { args: ["/workspace/portal.py"], background: true });
  const ready = await sandbox.runCmd("curl", {
    args: ["-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused", "-o", "/dev/null", `${PORTAL_URL}/`],
    timeout: 60,
  });
  if (!ready.success) throw new Error(`portal did not start (curl exit ${ready.exitCode})`);
}

/** Sign in the way a person does — fill the form, click the button. Every
 *  step is synchronized on the page's own state: the navigate primitive
 *  returns once the page settles, and the submit is confirmed by polling the
 *  location rather than trusting one shot's timing. */
export async function signIn(sandbox: Runtime, browserId: string): Promise<void> {
  const nav = await sandbox.browser.navigate(browserId, `${PORTAL_URL}/`);
  if (!nav.settled) throw new Error(`portal navigation did not settle: ${JSON.stringify(nav)}`);
  await waitFor(sandbox, browserId, "!!document.querySelector('#email')", true, 10_000, "login form render");
  await sandbox.browser.fill(browserId, css("#email"), { text: "ops@example.com" });
  await sandbox.browser.fill(browserId, css("#pw"), { text: "demo-password" });
  await waitFor(sandbox, browserId, "document.querySelector('#pw').value", "demo-password", 5_000, "form fill");
  await sandbox.browser.click(browserId, css("#signin"));
  await waitFor(sandbox, browserId, "location.pathname", "/reports", 10_000, "sign-in navigation");
  await waitFor(sandbox, browserId, "document.querySelectorAll('a.dl').length", REPORTS.length, 10_000, "reports page render");
}

/** Click a report link and return the guest path of the completed download.
 *  The browser stores downloads under its own names; the API's `path` is
 *  the source of truth. */
export async function download(sandbox: Runtime, browserId: string, name: string): Promise<string> {
  await sandbox.browser.click(browserId, css(`a[href='/download/${name}']`));
  const entries = await sandbox.browser.downloads(browserId, { waitName: name, timeoutMs: DOWNLOAD_TIMEOUT_MS });
  const entry = entries.find((d) => d.filename === name && d.state === "completed");
  if (!entry) throw new Error(`download ${name} did not complete: ${JSON.stringify(entries)}`);
  console.log(`download: ${name} → ${entry.path} (${entry.bytes} bytes)`);
  return entry.path;
}

async function main(): Promise<void> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const outDir = new URL("../results/", import.meta.url).pathname;
  await mkdir(outDir, { recursive: true });
  const started = Date.now();
  const client = new GravixLayer();
  const sandbox = await client.runtime.create({ template: TEMPLATE });
  console.log(`runtime ${sandbox.runtimeId}: created (${TEMPLATE})`);
  const summary = await execute(sandbox, outDir, started);
  console.log(summary);
  console.log(`artifacts: results/summary.json, results/${REPORTS.join(", results/")}`);
}

/**
 * The whole lifecycle given a machine: portal up, sign in, download, analyze,
 * pull artifacts — machine destroyed on every path. Exported so tests can
 * drive it with a scripted fake runtime.
 */
export async function execute(sandbox: Runtime, outDir: string, started = Date.now()): Promise<string> {
  const marks: Record<string, number> = {};
  const mark = (k: string) => {
    marks[k] = Number(((Date.now() - started) / 1000).toFixed(1));
  };
  mark("create");
  try {
    await startPortal(sandbox);
    mark("portal");
    console.log(`portal: serving on ${PORTAL_URL}`);

    // The browser runs on the machine's display (headless: false) — the same
    // browser a person could watch live, and the mode in which downloads are
    // captured by the downloads API. It opens blank; the explicit navigate in
    // signIn is what synchronizes on the page being settled.
    const { browserId } = await sandbox.browser.open({ headless: false });
    await signIn(sandbox, browserId);
    mark("signin");
    console.log("browser: signed in, reports page reached");

    const paths: string[] = [];
    for (const name of REPORTS) paths.push(await download(sandbox, browserId, name));
    mark("downloads");

    await sandbox.file.write("/workspace/analyze.py", ANALYZER);
    const analysis = await sandbox.runCmd("python3", { args: ["/workspace/analyze.py", ...paths] });
    if (!analysis.success) throw new Error(`analysis failed (exit ${analysis.exitCode}): ${analysis.stderr}`);
    const summary = analysis.stdout.trim();

    await writeFile(`${outDir}summary.json`, `${summary}\n`);
    for (const [i, name] of REPORTS.entries()) {
      const file = await sandbox.file.read(paths[i]);
      await writeFile(`${outDir}${name}`, file.content);
    }
    mark("artifacts");
    console.log(`elapsed: ${marks.artifacts}s total — stage marks: ${JSON.stringify(marks)}`);
    return summary;
  } finally {
    await sandbox.kill();
    console.log(`runtime ${sandbox.runtimeId}: destroyed`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
