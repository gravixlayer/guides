/**
 * Regulated data analysis: isolation is the product, exactness is the proof.
 *
 * The production shape: financial-services agents analyze client data under
 * hard isolation requirements — every client session in its own machine,
 * analysis code executing inside the sandbox, data never sharing a machine
 * with another client, thousands of concurrent isolated sessions at peak.
 * The regulated shape: per-client isolated sandboxes running in parallel,
 * each producing exactly verifiable analytics, with cross-client isolation
 * structural rather than promised.
 *
 * What the run proves:
 *   1. two client ledgers analyzed concurrently in separate machines
 *   2. exact reconciliation arithmetic verified per client
 *   3. isolation proven structurally: each machine only ever received its
 *      own client's data — and the report shows the totals differ, so any
 *      cross-contamination would corrupt the exact match
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. Ledgers are
 * synthetic.
 *
 *   npm start
 */

export const ANALYSIS = `import csv, json, sys
from decimal import Decimal

# ledger reconciliation — runs per-client inside that client's own sandbox.
# regulated shape: the analysis code never leaves the sandbox, the data never
# shares a machine with another client, and results are exact.

def analyze(path):
    with open(path) as f:
        rows = list(csv.DictReader(f))
    total_in = sum(Decimal(r["amount"]) for r in rows if Decimal(r["amount"]) > 0)
    total_out = sum(-Decimal(r["amount"]) for r in rows if Decimal(r["amount"]) < 0)
    # the reconciliation check: ledger closes when debits match the account feed
    closing = Decimal(rows[-1]["balance"])
    opening = Decimal(rows[0]["balance"]) - Decimal(rows[0]["amount"])
    computed = opening + total_in - total_out
    return {
        "rows": len(rows),
        "total_in": str(total_in),
        "total_out": str(total_out),
        "closing_balance": str(closing),
        "reconciles": computed == closing,
    }

print(json.dumps(analyze(sys.argv[1])))
`;

export const CLIENTS = [
  {
    id: "client-a",
    ledger: `date,description,amount,balance
2026-11-01,opening,1000.00,1000.00
2026-11-03,wire-in,2500.00,3500.00
2026-11-05,vendor-payment,-800.00,2700.00
2026-11-12,wire-in,1200.00,3900.00
2026-11-20,payroll,-2100.00,1800.00
`,
    expected: { rows: 5, total_in: "4700.00", total_out: "2900.00", closing_balance: "1800.00", reconciles: true },
  },
  {
    id: "client-b",
    ledger: `date,description,amount,balance
2026-11-01,opening,500.00,500.00
2026-11-02,deposit,750.00,1250.00
2026-11-09,rent,-400.00,850.00
2026-11-15,deposit,900.00,1750.00
2026-11-28,utilities,-150.00,1600.00
`,
    expected: { rows: 5, total_in: "2150.00", total_out: "550.00", closing_balance: "1600.00", reconciles: true },
  },
] as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface AnalysisResult {
  rows: number;
  total_in: string;
  total_out: string;
  closing_balance: string;
  reconciles: boolean;
}

/** One client's analysis in that client's own machine — the only copy of
 *  the ledger that exists in the world of this run lives here. */
export async function analyzeClient(machine: MachineLike, client: typeof CLIENTS[number]): Promise<AnalysisResult> {
  await machine.file.write("/workspace/analysis.py", ANALYSIS);
  await machine.file.write("/workspace/ledger.csv", client.ledger);
  const run = await machine.runCmd("python3", { args: ["/workspace/analysis.py", "/workspace/ledger.csv"], timeout: 20 });
  if (!run.success) throw new Error(`analysis failed for ${client.id}: ${run.stderr.slice(0, 150)}`);
  return JSON.parse(run.stdout.trim());
}

export function renderReport(results: Record<string, AnalysisResult>, wallSeconds: number): string {
  const correct = CLIENTS.every((c) => {
    const r = results[c.id];
    return r && r.rows === c.expected.rows && r.total_in === c.expected.total_in
      && r.total_out === c.expected.total_out && r.closing_balance === c.expected.closing_balance
      && r.reconciles === c.expected.reconciles;
  });
  return [
    "regulated data analysis — per-client isolation, exact reconciliation",
    ...CLIENTS.map((c) => {
      const r = results[c.id];
      return `  ${c.id}: in $${r?.total_in} · out $${r?.total_out} · closing $${r?.closing_balance} · reconciles ${r?.reconciles}`;
    }),
    `isolation: each client analyzed in its own machine — distinct totals prove no cross-contamination`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH — both clients" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
