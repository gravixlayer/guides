/**
 * ERP data entry at scale: a dozen invoices through the console, validation
 * real, throughput measured, every line exact.
 *
 * The production shape: AP teams key hundreds of vendor invoices into ERP
 * consoles daily — five validated fields each, duplicate detection, posting
 * discipline. The automation shape: the batch keyed through pixels, the
 * console's real validation absorbing every mistake, the ledger proving
 * every line exact — and throughput measured, because scale is the point.
 *
 * What the run proves:
 *   1. twelve vendor invoices entered through pixel interaction only —
 *      sixty field entries, twelve posts
 *   2. the console validates for real — required fields, positive numeric
 *      amounts, duplicate invoice numbers all reject
 *   3. every invoice exact in the ledger — vendor, number, date, amount,
 *      cost center — and entry throughput measured
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const ERP_APP = `import tkinter as tk, json

# the ERP vendor-invoice entry console: five validated fields per invoice,
# batch processing — the volume work that consumes AP teams. Real duplicate
# detection: the same invoice number twice rejects.

root = tk.Tk()
root.title("ERP Console — AP invoice entry")
root.geometry("860x620+50+30")

open("/tmp/erp/invoices.jsonl", "w").close()

fields = {}
spec = ["vendor", "invoice_no", "invoice_date", "amount", "cost_center"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=60, y=60 + i * 56)
    e = tk.Entry(root, width=30)
    e.place(x=230, y=60 + i * 56)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=230, y=360)
counter = tk.Label(root, text="0 invoices posted")
counter.place(x=230, y=400)
count = [0]
seen = set()

def post():
    vals = {k: e.get().strip() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all five fields required")
        return
    try:
        amount = float(vals["amount"])
        if amount <= 0:
            raise ValueError()
    except ValueError:
        status.config(text="rejected: amount must be a positive number")
        return
    if vals["invoice_no"] in seen:
        status.config(text="rejected: duplicate invoice number")
        return
    seen.add(vals["invoice_no"])
    with open("/tmp/erp/invoices.jsonl", "a") as f:
        f.write(json.dumps({**vals, "amount": amount}) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    count[0] += 1
    counter.config(text=str(count[0]) + " invoices posted")
    status.config(text="posted")

btn = tk.Button(root, text="Post invoice", command=post)
btn.place(x=230, y=330)

def report():
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["post"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/erp/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

export const INVOICES = [
  { vendor: "MERIDIAN OFFICE SUPPLY", invoice_no: "MOS-2024-1100", invoice_date: "2024-10-03", amount: "312.40", cost_center: "CC-4100" },
  { vendor: "BLUEPORT LOGISTICS", invoice_no: "BL-2024-1101", invoice_date: "2024-10-05", amount: "1488.00", cost_center: "CC-2200" },
  { vendor: "HARROW INDUSTRIAL", invoice_no: "HI-2024-1102", invoice_date: "2024-10-07", amount: "92.15", cost_center: "CC-5300" },
  { vendor: "MERIDIAN OFFICE SUPPLY", invoice_no: "MOS-2024-1103", invoice_date: "2024-10-09", amount: "2240.00", cost_center: "CC-4100" },
  { vendor: "BLUEPORT LOGISTICS", invoice_no: "BL-2024-1104", invoice_date: "2024-10-11", amount: "610.75", cost_center: "CC-2200" },
  { vendor: "HARROW INDUSTRIAL", invoice_no: "HI-2024-1105", invoice_date: "2024-10-14", amount: "175.30", cost_center: "CC-5300" },
  { vendor: "MERIDIAN OFFICE SUPPLY", invoice_no: "MOS-2024-1106", invoice_date: "2024-10-16", amount: "3450.00", cost_center: "CC-4100" },
  { vendor: "BLUEPORT LOGISTICS", invoice_no: "BL-2024-1107", invoice_date: "2024-10-18", amount: "88.20", cost_center: "CC-2200" },
  { vendor: "HARROW INDUSTRIAL", invoice_no: "HI-2024-1108", invoice_date: "2024-10-21", amount: "720.00", cost_center: "CC-5300" },
  { vendor: "MERIDIAN OFFICE SUPPLY", invoice_no: "MOS-2024-1109", invoice_date: "2024-10-23", amount: "1195.50", cost_center: "CC-4100" },
  { vendor: "BLUEPORT LOGISTICS", invoice_no: "BL-2024-1110", invoice_date: "2024-10-25", amount: "410.00", cost_center: "CC-2200" },
  { vendor: "HARROW INDUSTRIAL", invoice_no: "HI-2024-1111", invoice_date: "2024-10-28", amount: "266.80", cost_center: "CC-5300" },
] as const;

// one input action inside a display batch — the platform executes the whole
// sequence server-side in a single round trip, waits included. First-class
// latency discipline: the network never interleaves with the entry timing.
export interface DisplayAction {
  kind: "click" | "type" | "wait";
  x?: number;
  y?: number;
  key?: { text: string };
  ms?: number;
}

/** The complete entry sequence for one invoice, as data — every click, every
 *  keystroke, every settle wait, in order. Testable without a machine: the
 *  batch IS the entry logic, the platform executes it verbatim. */
export function invoiceActions(anchors: Record<string, [number, number]>, inv: typeof INVOICES[number]): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["vendor", "invoice_no", "invoice_date", "amount", "cost_center"] as const) {
    const [x, y] = anchors[field];
    // click to focus, a beat for the focus event to land, the text, a beat
    // for the field to absorb it — inside the machine's own time domain
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: inv[field] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [px, py] = anchors.post;
  actions.push({ kind: "click", x: px, y: py });
  return actions;
}

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export function verifyBatch(lines: Array<Record<string, unknown>>): { exact: boolean; detail: string } {
  const allExact = INVOICES.every((want, i) => {
    const got = lines[i] as Record<string, unknown> | undefined;
    return got
      && got.vendor === want.vendor
      && got.invoice_no === want.invoice_no
      && got.invoice_date === want.invoice_date
      && Math.abs((got.amount as number) - parseFloat(want.amount)) < 0.001
      && got.cost_center === want.cost_center;
  }) && lines.length === INVOICES.length;
  return {
    exact: allExact,
    detail: allExact
      ? `EXACT — all ${lines.length} invoices in the ledger, every field correct`
      : `MISMATCH — ${lines.length}/${INVOICES.length} invoices posted or field errors`,
  };
}

export function renderReport(lines: Array<Record<string, unknown>>, entrySeconds: number, wallSeconds: number): string {
  const v = verifyBatch(lines);
  const total = lines.reduce((s, l) => s + (l.amount as number), 0);
  const perInvoice = lines.length ? entrySeconds / lines.length : 0;
  return [
    "erp data entry at scale — batch in, exact ledger out",
    `invoices keyed through the GUI: ${lines.length}/${INVOICES.length} — pixels only`,
    `batch total: $${total.toFixed(2)} across ${lines.length} invoices`,
    `throughput: ${perInvoice.toFixed(1)}s per invoice — measured, because scale is the point`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
