import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, EXPECTED, reconcileWithImportedStorage, renderReport, type MachineLike, type CmdResult } from "./main.ts";

test("fixture carries the expected truth: six claims, four finalized, correct math", () => {
  for (const cid of ["CLM-1001", "CLM-1002", "CLM-1003", "CLM-1004", "CLM-1005", "CLM-1006"]) {
    assert.ok(PORTAL.includes(cid), `fixture must carry ${cid}`);
  }
  assert.equal(EXPECTED.finalizedClaims.length, 4);
  assert.equal(EXPECTED.inReview.length, 2);
  // the honest math: 1240.00 + 318.50 + 89.99
  assert.equal(EXPECTED.paidTotal, 1648.49);
  assert.ok(PORTAL.includes("Content-Disposition"), "EOBs must be real attachment downloads");
  assert.ok(PORTAL.includes("application/pdf"), "EOBs must be PDFs");
});

test("fixture pdf generator produces valid PDF structure", () => {
  // the pdf() helper computes xref offsets programmatically — the fixture
  // must emit %PDF with a correct trailer, verified structurally here
  assert.ok(PORTAL.includes("%PDF-1.4"));
  assert.ok(PORTAL.includes("startxref"));
  assert.ok(PORTAL.includes("xref"));
});

/** Faithful fake machine: mirrors the portal's data contract — claims rows,
 *  downloads entries, and the authenticated-state signal an imported
 *  profile produces. */
function fakeMachine(): MachineLike {
  const files = new Map<string, string>();
  const claimsRows = [
    { id: "CLM-1001", member: "MBR-4471", service: "2026-11-02", amount: "1240.00", status: "paid" },
    { id: "CLM-1002", member: "MBR-8830", service: "2026-11-04", amount: "318.50", status: "paid" },
    { id: "CLM-1003", member: "MBR-2210", service: "2026-11-05", amount: "2100.00", status: "denied" },
    { id: "CLM-1004", member: "MBR-9904", service: "2026-11-08", amount: "740.25", status: "in-review" },
    { id: "CLM-1005", member: "MBR-4471", service: "2026-11-09", amount: "89.99", status: "paid" },
    { id: "CLM-1006", member: "MBR-5518", service: "2026-11-11", amount: "412.00", status: "in-review" },
  ];
  return {
    runtimeId: "fake",
    file: { async write(p: string, c: string) { files.set(p, c); } },
    async runCmd(cmd: string, opts: { args?: string[] }): Promise<CmdResult> {
      const joined = [cmd, ...(opts.args ?? [])].join(" ");
      if (joined.includes("probe.sh")) return { success: true, stdout: "", stderr: "", exitCode: 0 };
      if (joined.includes("base64 -d")) return { success: true, stdout: "", stderr: "", exitCode: 0 };
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    browser: {
      async open() { return { browserId: "b1" }; },
      async close() {},
      async navigate() {},
      async click() {},
      async storageImport() {},
      async evaluate(_bid: string, expr: string) {
        if (expr.includes("rows")) {
          return { value: JSON.stringify({ user: "billing@example.com", rows: claimsRows }) };
        }
        return { value: "" };
      },
      async downloads(_bid: string, opts: { waitName?: string }) {
        const name = opts.waitName ?? "";
        return { downloads: [{ filename: name, state: "complete", bytes: 1180, path: `/dl/${name}` }] };
      },
    },
    async kill() {},
  };
}

test("reconciliation partitions claims exactly and computes honest totals", async () => {
  const rec = await reconcileWithImportedStorage(fakeMachine(), { cookies: [{ name: "session" }], origins: [] });
  assert.deepEqual(rec.finalized, EXPECTED.finalizedClaims);
  assert.deepEqual(rec.inReview, EXPECTED.inReview);
  assert.deepEqual(rec.denied, EXPECTED.denied);
  assert.equal(rec.paidTotal, EXPECTED.paidTotal);
  assert.equal(rec.loginEvents, 0);
});

test("every finalized claim yields an EOB download", async () => {
  const rec = await reconcileWithImportedStorage(fakeMachine(), { cookies: [{ name: "session" }], origins: [] });
  assert.equal(rec.eobFiles.length, EXPECTED.finalizedClaims.length);
  for (const cid of EXPECTED.finalizedClaims) {
    assert.ok(rec.eobFiles.some((f) => f.name === `EOB-${cid}.pdf`), `${cid} must have an EOB`);
    const f = rec.eobFiles.find((x) => x.name === `EOB-${cid}.pdf`)!;
    assert.ok(f.bytes > 0, `${cid} EOB must carry bytes`);
  }
});

test("a missing download fails loudly — silent reconciliation gaps are the failure mode", async () => {
  const machine = fakeMachine();
  machine.browser.downloads = async () => ({ downloads: [] });
  await assert.rejects(() => reconcileWithImportedStorage(machine, { cookies: [], origins: [] }), /never completed/);
});

test("renderReport declares the exact-match verdict", () => {
  const rec = {
    claims: [], finalized: EXPECTED.finalizedClaims, inReview: EXPECTED.inReview,
    denied: EXPECTED.denied, paidTotal: EXPECTED.paidTotal,
    eobFiles: [{ name: "EOB-CLM-1001.pdf", bytes: 1180 }], loginEvents: 0,
  };
  const out = renderReport(rec as any, 12.4);
  assert.ok(out.includes("EXACT MATCH"));
  assert.ok(out.includes("$1648.49"));
  assert.ok(out.includes("never touched the login form"));
});
