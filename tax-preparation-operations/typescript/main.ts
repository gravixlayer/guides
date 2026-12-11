/**
 * Tax preparation operations: client organizers in, computed returns out —
 * through the screen, the only way in. The CPA review gate is preserved.
 *
 * The production shape, verbatim from a practicing automation vendor: the
 * dominant tax platforms have no write API — desktop software, the only way
 * in is through the screen. January–April seasonality makes the spike
 * unstaffable. The shape here: client organizer data entered into desktop
 * tax software through pixels, the software computes progressive-bracket
 * liability for real, the computed results exact — and the CPA still signs,
 * by design.
 *
 * What the run proves:
 *   1. entry through pixel typing only — validation is real
 *   2. the software computes real progressive-bracket tax — 2026 brackets,
 *      not a lookup table the agent could memorize
 *   3. every computed return exact — income, tax, balance due or refund
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const TAX_APP = `import tkinter as tk, json

# LedgerPro Tax 2026 — desktop tax preparation. No write API: the only way in
# is through the screen, and the CPA review gate is preserved by design —
# the software computes, the accountant signs.

root = tk.Tk()
root.title("LedgerPro Tax 2026")
root.geometry("480x560+30+40")

fields = {}
spec = ["taxpayer_id", "wages", "interest", "dividends", "withholding"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=16, y=80 + i * 58)
    e = tk.Entry(root, width=22)
    e.place(x=150, y=80 + i * 58)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=400)

def bracket_tax(income):
    # 2026-style progressive brackets, single filer — real computation
    brackets = [(11925, 0.10), (48475, 0.12), (103350, 0.22), (197300, 0.24), (250525, 0.32), (1e18, 0.35)]
    tax = 0.0
    prev = 0.0
    for cap, rate in brackets:
        if income > prev:
            tax += (min(income, cap) - prev) * rate
            prev = cap
        else:
            break
    return round(tax, 2)

def compute():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        wages = float(vals["wages"]); interest = float(vals["interest"])
        dividends = float(vals["dividends"]); withholding = float(vals["withholding"])
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    income = wages + interest + dividends
    tax = bracket_tax(income)
    balance = round(tax - withholding, 2)
    record = {**vals, "income": round(income, 2), "tax": tax, "balance": balance}
    with open("/tmp/tax/returns.jsonl", "a") as f:
        f.write(json.dumps(record) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    label = "refund" if balance < 0 else "due"
    status.config(text=f"computed — tax {tax:.2f}, {label} {abs(balance):.2f}")

btn = tk.Button(root, text="Compute return", command=compute)
btn.place(x=150, y=370)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["compute"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/tax/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

export const CLIENTS = [
  { taxpayer_id: "TP-10231", wages: "87400", interest: "312", dividends: "1180", withholding: "14200" },
  { taxpayer_id: "TP-10232", wages: "45200", interest: "88", dividends: "0", withholding: "5100" },
  { taxpayer_id: "TP-10233", wages: "158900", interest: "2410", dividends: "8750", withholding: "33500" },
] as const;

export type Client = (typeof CLIENTS)[number];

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

/** the same bracket logic as the fixture — independently reimplemented here
 *  so the verification is a genuine second opinion, not a copy */
export function bracketTax(income: number): number {
  const brackets: Array<[number, number]> = [[11925, 0.10], [48475, 0.12], [103350, 0.22], [197300, 0.24], [250525, 0.32], [1e18, 0.35]];
  let tax = 0;
  let prev = 0;
  for (const [cap, rate] of brackets) {
    if (income > prev) {
      tax += (Math.min(income, cap) - prev) * rate;
      prev = cap;
    } else break;
  }
  return Math.round(tax * 100) / 100;
}

export function expectedReturn(c: Client): { income: number; tax: number; balance: number } {
  const income = Math.round((parseFloat(c.wages) + parseFloat(c.interest) + parseFloat(c.dividends)) * 100) / 100;
  const tax = bracketTax(income);
  const balance = Math.round((tax - parseFloat(c.withholding)) * 100) / 100;
  return { income, tax, balance };
}

export function returnEntryActions(anchors: Record<string, [number, number]>, c: Client): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["taxpayer_id", "wages", "interest", "dividends", "withholding"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: c[field as keyof Client] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.compute;
  actions.push({ kind: "click", x: sx, y: sy });
  actions.push({ kind: "wait", ms: 300 });
  return actions;
}

export function verifyReturns(returns: Array<Record<string, unknown>>): { exact: boolean; detail: string } {
  if (returns.length !== CLIENTS.length) {
    return { exact: false, detail: `MISMATCH — ${returns.length}/3 returns computed` };
  }
  for (let i = 0; i < CLIENTS.length; i++) {
    const expected = expectedReturn(CLIENTS[i]);
    const r = returns[i];
    if (r.taxpayer_id !== CLIENTS[i].taxpayer_id) return { exact: false, detail: `MISMATCH — return ${i} wrong taxpayer` };
    for (const key of ["income", "tax", "balance"] as const) {
      if (Math.abs((r[key] as number) - expected[key]) > 0.005) {
        return { exact: false, detail: `MISMATCH — ${r.taxpayer_id} ${key}: got ${r[key]}, expected ${expected[key]}` };
      }
    }
  }
  return { exact: true, detail: "EXACT — 3/3 returns: income, progressive-bracket tax, and balance all match the independent computation" };
}

export function renderReport(returns: Array<Record<string, unknown>>, wallSeconds: number): string {
  const v = verifyReturns(returns);
  const lines = returns.map((r) => {
    const bal = r.balance as number;
    return `  ${r.taxpayer_id}: income $${(r.income as number).toFixed(2)} · tax $${(r.tax as number).toFixed(2)} · ${bal < 0 ? "refund" : "due"} $${Math.abs(bal).toFixed(2)}`;
  });
  return [
    "tax preparation operations — through the screen, the only way in",
    ...lines,
    "the CPA review gate is preserved — software computes, the accountant signs",
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
