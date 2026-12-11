/**
 * Loan origination processing: intake documents into the LOS through the
 * screen — real debt-to-income evaluation, pipeline exact.
 *
 * The production shape: document indexing and data entry inside the LOS is
 * the documented top bottleneck in mortgage lending — hundreds of documents
 * per loan, hundreds to thousands of loans a month, temps hired for spikes.
 * The shape here: borrower intake entered into the loan origination system
 * through pixels, the platform computes real debt-to-income and applies the
 * 43% qualified-mortgage threshold, every pipeline decision exact.
 *
 * What the run proves:
 *   1. entry through pixel typing only — validation is real
 *   2. the LOS computes real DTI — monthly debt over monthly income — and the
 *      43% threshold decides eligible vs refer, the real underwriting rule
 *   3. every pipeline record exact — including the boundary case at 43%
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const LOS_APP = `import tkinter as tk, json

# LoanDesk LOS 7 — the loan origination system. Intake data entry, real
# debt-to-income evaluation, pipeline persistence. No API: the screen is
# the interface, exactly like the dominant production platforms.

root = tk.Tk()
root.title("LoanDesk LOS 7")
root.geometry("490x580+30+40")

fields = {}
spec = ["application_id", "borrower", "annual_income", "monthly_debt", "loan_amount"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=76 + i * 56)
    e = tk.Entry(root, width=22)
    e.place(x=150, y=76 + i * 56)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=420)

def submit():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        income = float(vals["annual_income"])
        debt = float(vals["monthly_debt"])
        amount = float(vals["loan_amount"])
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    monthly_income = income / 12.0
    dti = round(debt / monthly_income * 100, 2) if monthly_income > 0 else 999.0
    decision = "refer" if dti > 43.0 else "eligible"
    record = {**vals, "dti": dti, "decision": decision}
    with open("/tmp/los/pipeline.jsonl", "a") as f:
        f.write(json.dumps(record) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text=f"{decision} — dti {dti}%")

btn = tk.Button(root, text="Submit to pipeline", command=submit)
btn.place(x=150, y=386)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["submit"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/los/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

// three applications — one clearly eligible, one clearly refer, one boundary
export const APPLICATIONS = [
  { application_id: "LN-55201", borrower: "R. Calloway", annual_income: "96000", monthly_debt: "2400", loan_amount: "385000" },
  { application_id: "LN-55202", borrower: "S. Delacroix", annual_income: "58000", monthly_debt: "2650", loan_amount: "290000" },
  { application_id: "LN-55203", borrower: "M. Ferreira", annual_income: "120000", monthly_debt: "4300", loan_amount: "475000" },
] as const;

export type Application = (typeof APPLICATIONS)[number];

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface DisplayAction {
  kind: "click" | "type" | "wait";
  x?: number;
  y?: number;
  key?: { text: string };
  ms?: number;
}

/** independent DTI — the second-opinion computation for verification */
export function dtiOf(a: Application): number {
  const monthlyIncome = parseFloat(a.annual_income) / 12.0;
  return Math.round((parseFloat(a.monthly_debt) / monthlyIncome) * 10000) / 100;
}

export function decisionOf(a: Application): string {
  return dtiOf(a) > 43.0 ? "refer" : "eligible";
}

export function applicationEntryActions(anchors: Record<string, [number, number]>, a: Application): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["application_id", "borrower", "annual_income", "monthly_debt", "loan_amount"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: a[field as keyof Application] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.submit;
  actions.push({ kind: "click", x: sx, y: sy });
  actions.push({ kind: "wait", ms: 300 });
  return actions;
}

export function verifyPipeline(records: Array<Record<string, unknown>>): { exact: boolean; detail: string } {
  if (records.length !== APPLICATIONS.length) {
    return { exact: false, detail: `MISMATCH — ${records.length}/3 pipeline records` };
  }
  for (let i = 0; i < APPLICATIONS.length; i++) {
    const a = APPLICATIONS[i];
    const r = records[i];
    if (r.application_id !== a.application_id) return { exact: false, detail: `MISMATCH — record ${i} wrong application` };
    const expectedDti = dtiOf(a);
    const expectedDecision = decisionOf(a);
    if (Math.abs((r.dti as number) - expectedDti) > 0.005) {
      return { exact: false, detail: `MISMATCH — ${r.application_id} dti ${r.dti} vs expected ${expectedDti}` };
    }
    if (r.decision !== expectedDecision) {
      return { exact: false, detail: `MISMATCH — ${r.application_id} decision ${r.decision} vs expected ${expectedDecision}` };
    }
  }
  return { exact: true, detail: "EXACT — 3/3 applications: DTI and threshold decisions match the independent computation" };
}

export function renderReport(records: Array<Record<string, unknown>>, wallSeconds: number): string {
  const v = verifyPipeline(records);
  const lines = records.map((r) => `  ${r.application_id} — ${r.borrower}: dti ${r.dti}% · ${r.decision}`);
  return [
    "loan origination processing — through the screen, the only way in",
    ...lines,
    "threshold: 43% qualified-mortgage rule — real underwriting logic",
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
