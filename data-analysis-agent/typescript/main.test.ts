import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, analyze, renderLedger, type RuntimeLike, type CmdResult } from "./main.ts";

test("parseArgs validates row counts", () => {
  assert.equal(parseArgs([]).rows, 200000);
  assert.equal(parseArgs(["--rows", "5000"]).rows, 5000);
  assert.throws(() => parseArgs(["--rows", "10"]), /invalid/);
  assert.throws(() => parseArgs(["--rows", "99999999"]), /invalid/);
});

/** Faithful fake: the dataset really exists in the tree, probe and analyze
 *  really scan it — the byte ledger is computed from actual output sizes. */
function fakeMachine(rowCount: number): RuntimeLike & { tree: Map<string, string> } {
  const tree = new Map<string, string>();
  const csvBody = "region,month,units,revenue\n" + "north,3,10,500.0\n".repeat(rowCount);
  return {
    tree,
    runtimeId: "rt-1",
    file: { async write(p: string, c: string) { tree.set(p, c); } },
    async runCmd(_c: string, opts: { args?: string[] }): Promise<CmdResult> {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("mkdir")) return { success: true, stdout: "", stderr: "", exitCode: 0 };
      if (joined.includes("generate.py")) { tree.set("/data/events.csv", csvBody); return { success: true, stdout: `${rowCount} rows written\n`, stderr: "", exitCode: 0 }; }
      if (joined.includes("stat -c%s")) return { success: true, stdout: `${csvBody.length}\n`, stderr: "", exitCode: 0 };
      if (joined.includes("probe.py")) {
        const lines = csvBody.split("\n").length - 2;
        return { success: true, stdout: JSON.stringify({ columns: ["region", "month", "units", "revenue"], rows: lines }) + "\n", stderr: "", exitCode: 0 };
      }
      if (joined.includes("analyze.py")) return { success: true, stdout: JSON.stringify({ total_revenue: 500 * rowCount, share_of_top_region: 1.0 }) + "\n", stderr: "", exitCode: 0 };
      if (joined.includes("report.json")) {
        const report = JSON.stringify({ revenue_by_region: { north: 500 * rowCount }, total_revenue: 500 * rowCount }, null, 2);
        return { success: true, stdout: report, stderr: "", exitCode: 0 };
      }
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async kill() {},
  };
}

test("analyze: dataset stays in the guest, context bytes are small and counted", async () => {
  const m = fakeMachine(5000);
  const r = await analyze(m, 5000);
  assert.equal(r.rowCount, 5000);
  assert.deepEqual(r.columns, ["region", "month", "units", "revenue"]);
  assert.ok(r.datasetBytes > 50000); // the csv is real and large
  assert.ok(r.contextBytes < r.datasetBytes / 100); // the ledger's claim
  assert.equal((r.report as { total_revenue: number }).total_revenue, 2500000);
});

test("renderLedger reports the compression honestly", () => {
  const out = renderLedger({
    columns: ["a"], rowCount: 200000, report: {}, reportJson: "",
    datasetBytes: 20e6, contextBytes: 4e3, seconds: 42,
  });
  assert.ok(out.includes("20.0MB"));
  assert.ok(out.includes("4.0KB"));
  assert.ok(out.includes("5000x"));
});
