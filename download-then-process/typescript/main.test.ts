import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PORTAL, ANALYZER } from "./main.js";

// The portal and analyzer ship as embedded Python — they must be valid
// Python and the analyzer must produce correct numbers on known input.
function pyCompile(name: string, src: string) {
  const dir = mkdtempSync(join(tmpdir(), "b5test-"));
  const f = join(dir, name);
  writeFileSync(f, src);
  execFileSync("python3", ["-m", "py_compile", f]);
  return dir;
}

test("portal is valid Python", () => {
  pyCompile("portal.py", PORTAL);
});

test("portal serves login, reports and generated download links", () => {
  assert.match(PORTAL, /id=email/);
  assert.match(PORTAL, /id=signin/);
  // links are f-string generated for n in (1,2,3) — assert template + range + route
  assert.match(PORTAL, /report-\{n\}\.csv/);
  assert.match(PORTAL, /for n in \(1,2,3\)/);
  assert.match(PORTAL, /\/download\/report-/);
  assert.match(PORTAL, /Content-Disposition.*attachment/);
  // the fixture dataset: 120 invoices across three vendors, deterministic seed
  assert.match(PORTAL, /random\.seed\(42\)/);
  assert.match(PORTAL, /range\(1, 121\)/);
});

test("analyzer is valid Python and correct on fixture data", () => {
  const dir = pyCompile("analyze.py", ANALYZER);
  writeFileSync(join(dir, "report-1.csv"), "invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\nINV-2,acme,50.0,pending\n");
  writeFileSync(join(dir, "report-2.csv"), "invoice_id,vendor,amount,status\nINV-3,globex,200.0,overdue\n");
  const out = JSON.parse(execFileSync("python3", [join(dir, "analyze.py"), join(dir, "report-1.csv"), join(dir, "report-2.csv")], { encoding: "utf-8" }));
  assert.equal(out.invoices, 3);
  assert.equal(out.total_amount, 350);
  assert.deepEqual(out.by_status, { paid: 1, pending: 1, overdue: 1 });
  assert.equal(out.by_vendor.acme, 150);
  assert.equal(out.by_vendor.globex, 200);
});
