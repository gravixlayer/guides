/**
 * Cross-application office workflows: hours out of the tracker, invoices into
 * the writer — the glue work that eats office teams alive, done exactly.
 *
 * The production shape: consultants log billable hours in one desktop
 * application; invoicing lives in another. Every month someone exports,
 * re-keys, calculates, and double-checks — thousands of hours of office work
 * in aggregate. The shape here: the tracker's own CSV export invoked through
 * pixels, every row re-entered into the invoice writer as server-side act
 * batches, amounts computed by the receiving system, totals exact in its log.
 *
 * What the run proves:
 *   1. the CSV export does not exist before the pixel click causes it
 *   2. three invoices entered through pixel typing only — validation is real
 *   3. invoice amounts exact: hours × rate per row, grand total exact
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const TRACKER_APP = `import tkinter as tk, json

# TimeTracker Pro — billable hours live here, desktop-native, no export API
# beyond its own CSV affordance.

root = tk.Tk()
root.title("TimeTracker Pro")
root.geometry("470x440+20+40")

data = json.loads(open("/tmp/of/hours.json").read())
tree_frame = tk.Frame(root)
tree_frame.place(x=30, y=70)

y = 70
for row in data:
    tk.Label(root, text=f"{row['consultant']} · {row['client']} · {row['hours']}h · \${row['rate']}/h").place(x=30, y=y)
    y += 52

def export_csv():
    with open("/tmp/of/hours_export.csv", "w") as f:
        f.write("consultant,client,hours,rate\\n")
        for row in data:
            f.write(f"{row['consultant']},{row['client']},{row['hours']},{row['rate']}\\n")

btn = tk.Button(root, text="Export CSV", command=export_csv)
btn.place(x=30, y=20)

def report():
    root.update_idletasks()
    x = btn.winfo_rootx() + btn.winfo_width() // 2
    y2 = btn.winfo_rooty() + btn.winfo_height() // 2
    open("/tmp/of/anchors_tracker.json", "w").write(json.dumps({"export_button": [x, y2]}))

root.after(2000, report)
root.mainloop()
`;

export const INVOICER_APP = `import tkinter as tk, json

# InvoiceWriter 4 — invoices are composed here. Entry only, validated, persisted.

root = tk.Tk()
root.title("InvoiceWriter 4")
root.geometry("490x480+510+40")

fields = {}
spec = ["client", "consultant", "hours", "rate"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.title() + ":").place(x=20, y=70 + i * 64)
    e = tk.Entry(root, width=24)
    e.place(x=140, y=70 + i * 64)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=140, y=350)

def save():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        amount = float(vals["hours"]) * float(vals["rate"])
    except ValueError:
        status.config(text="rejected: hours and rate must be numeric")
        return
    with open("/tmp/of/invoices.jsonl", "a") as f:
        f.write(json.dumps({**vals, "amount": round(amount, 2)}) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="saved — total $" + f"{amount:,.2f}")

btn = tk.Button(root, text="Save invoice", command=save)
btn.place(x=140, y=320)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["save"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/of/anchors_invoicer.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

export const HOURS = [
  { consultant: "A. Whitfield", client: "Meridian Bank", hours: "12.5", rate: "180" },
  { consultant: "J. Okafor", client: "Meridian Bank", hours: "8", rate: "150" },
  { consultant: "A. Whitfield", client: "Cypress Health", hours: "6.25", rate: "180" },
] as const;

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

export function exportButtonActions(anchor: [number, number]): DisplayAction[] {
  return [
    { kind: "click", x: anchor[0], y: anchor[1] },
    { kind: "wait", ms: 400 },
  ];
}

/** one invoice entry batch — four fields then save, server-side */
export function invoiceEntryActions(anchors: Record<string, [number, number]>, row: { client: string; consultant: string; hours: string; rate: string }): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["client", "consultant", "hours", "rate"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: row[field as keyof typeof row] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.save;
  actions.push({ kind: "click", x: sx, y: sy });
  actions.push({ kind: "wait", ms: 250 });
  return actions;
}

export function expectedAmounts(): number[] {
  return HOURS.map((r) => Math.round(parseFloat(r.hours) * parseFloat(r.rate) * 100) / 100);
}

export function expectedTotal(): number {
  return Math.round(expectedAmounts().reduce((a, b) => a + b, 0) * 100) / 100;
}

export function verifyInvoices(invoices: Array<{ amount: number }>): { exact: boolean; detail: string } {
  const amounts = invoices.map((i) => i.amount);
  const expected = expectedAmounts();
  const exact = JSON.stringify(amounts) === JSON.stringify(expected);
  return {
    exact,
    detail: exact
      ? `EXACT — ${invoices.length} invoices, amounts ${amounts.join(" + ")} = $${expectedTotal().toFixed(2)}`
      : `MISMATCH — amounts ${amounts.join(",")} · expected ${expected.join(",")}`,
  };
}

export function renderReport(invoices: Array<{ amount: number }>, wallSeconds: number): string {
  const v = verifyInvoices(invoices);
  return [
    "cross-application office workflows — hours out of the tracker, invoices in the writer",
    `grand total: $${expectedTotal().toFixed(2)} across ${invoices.length} invoices`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
