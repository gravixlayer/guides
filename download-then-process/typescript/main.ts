#!/usr/bin/env tsx
/**
 * Download-then-process in one machine — end-to-end.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. Everything else is
 * provisioned by this program, inside one runtime:
 *
 *   1. a synthetic vendor portal (Python stdlib — no dependencies) is written
 *      into the sandbox and started on localhost
 *   2. a browser signs in, navigates to the reports page, downloads three CSVs
 *   3. the files land inside the same machine — no transfer, no second system
 *   4. the same machine parses them into one summary dataset
 *   5. artifacts come back: results/summary.json plus the raw downloads
 *
 * The machine is destroyed on every path, including failure.
 *
 *   export GRAVIXLAYER_API_KEY=...
 *   npm install && npm start
 */
import { mkdir, writeFile } from "node:fs/promises";
import { GravixLayer } from "gravixlayer";

const css = (v: string) => ({ by: "css" as const, value: v });

/** The synthetic vendor portal — a self-contained Python stdlib server.
 *  Login accepts any credentials; /reports links three CSV downloads
 *  generated on the fly. Original work written for this guide. */
const PORTAL = `import http.server, csv, io, random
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

/** The analysis that runs inside the same machine — stdlib Python over the
 *  downloaded CSVs, wherever the browser dropped them. */
const ANALYZER = `import csv, json, sys, pathlib
rows = []
for p in sorted(pathlib.Path(sys.argv[1]).rglob("report-*.csv")):
    with open(p) as f:
        rows.extend(list(csv.DictReader(f)))
out = {
    "invoices": len(rows),
    "total_amount": round(sum(float(r["amount"]) for r in rows), 2),
    "by_status": {},
    "by_vendor": {},
}
for r in rows:
    out["by_status"][r["status"]] = out["by_status"].get(r["status"], 0) + 1
    out["by_vendor"][r["vendor"]] = round(out["by_vendor"].get(r["vendor"], 0) + float(r["amount"]), 2)
print(json.dumps(out, indent=2))
`;

async function main() {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const outDir = new URL("../results/", import.meta.url).pathname;
  await mkdir(outDir, { recursive: true });
  const client = new GravixLayer();
  const sandbox = await client.runtime.create({ template: "browser-small" });
  const rid = sandbox.runtimeId;
  console.log(`runtime ${rid}: created (browser-small)`);
  try {
    // 1. Provision the synthetic vendor portal inside the machine.
    await sandbox.files.write("/workspace/portal.py", PORTAL);
    await sandbox.files.write("/workspace/analyze.py", ANALYZER);
    await sandbox.runCmd("nohup python3 /workspace/portal.py >/tmp/portal.log 2>&1 &");
    await sandbox.runCmd("for i in $(seq 1 30); do curl -sf -o /dev/null http://127.0.0.1:8080/ && break; sleep 0.2; done");
    console.log("portal: serving on 127.0.0.1:8080");

    // 2. Drive the browser: sign in, open reports, click each download.
    const bid = (await sandbox.browser.open({ url: "http://127.0.0.1:8080/", headless: true })).browserId;
    console.log(`browser: ${bid}`);
    await sandbox.browser.type(bid, css("#email"), "ops@example.com", { delayMs: 10 });
    await sandbox.browser.type(bid, css("#pw"), "not-a-real-password", { delayMs: 10 });
    await sandbox.browser.click(bid, css("#signin"));
    await sandbox.browser.navigate(bid, "http://127.0.0.1:8080/reports", { waitUntil: "load" });
    for (const n of [1, 2, 3]) {
      await sandbox.browser.click(bid, css(`a[href='/download/report-${n}.csv']`));
      await sandbox.browser.downloads(bid, { waitName: `report-${n}.csv`, timeoutMs: 15_000 });
      console.log(`download: report-${n}.csv landed`);
    }

    // 3. Locate the downloads wherever they landed, process them in place.
    const ls = await sandbox.runCmd("find /workspace /root /tmp -name 'report-*.csv' 2>/dev/null | head -5");
    const first = String(ls.stdout ?? "").trim().split("\n")[0];
    if (!first) throw new Error("downloads not found in the machine");
    const dir = first.slice(0, first.lastIndexOf("/"));
    console.log(`downloads directory: ${dir}`);
    const proc = await sandbox.runCmd(`python3 /workspace/analyze.py ${dir}`);
    if ((proc as { exitCode?: number }).exitCode) throw new Error(`analysis failed: ${proc.stderr}`);
    const summary = String(proc.stdout ?? "").trim();

    // 4. Artifacts come back: the summary dataset plus the raw downloads.
    await writeFile(`${outDir}summary.json`, summary + "\n");
    for (const n of [1, 2, 3]) {
      const raw = await sandbox.files.read(`${dir}/report-${n}.csv`);
      const text = typeof raw === "string" ? raw : String((raw as { content?: string }).content ?? "");
      await writeFile(`${outDir}report-${n}.csv`, text);
    }
    console.log(`artifacts: results/summary.json + report-{1,2,3}.csv`);
    console.log(summary);
  } finally {
    await sandbox.kill();
    console.log(`runtime ${rid}: destroyed`);
  }
}

main().catch((e) => { console.error(`error: ${e instanceof Error ? e.message : e}`); process.exit(1); });
