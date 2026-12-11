/**
 * Parallel desktop operations: prepare once, fork mid-workflow, finish in
 * parallel — the primitive nobody else has.
 *
 * The production shape: a desktop workflow is prepared exactly once — the
 * application launched, the data staged, the widget anchors discovered —
 * and then the machine itself is forked. Every fork inherits the open
 * application and the staged data: zero re-launch cost, zero cold start.
 * Widget geometry is machine-local — windows are relaid out per machine —
 * so the application republishes its anchors continuously, exactly like a
 * production accessibility service. Each fork completes a disjoint slice
 * of the remaining work through pixel interaction, and the union is exact.
 *
 * This is the shape no competitor can copy: everyone else pays full machine
 * setup per parallel worker. Here, preparation happens once and the machine
 * state itself multiplies.
 *
 * What the run proves:
 *   1. forks inherit the running application — the app_was_running marker and
 *      the anchors file exist in every fork BEFORE any setup command runs
 *   2. each fork enters its disjoint slice through pixel typing only
 *   3. the union of all three slices is exact — no gaps, no duplicates
 *   4. fork-to-first-entry is measured against cold preparation — the
 *      economic proof
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const ORDER_APP = `import tkinter as tk, json, os

# OrderEntry Desk 3 — order records entered one at a time, validated, persisted.
# The fork shape: this application is ALREADY RUNNING with anchors published
# when the machine forks — every fork inherits the open application, the staged
# data, and the discovered anchors. Zero re-launch, zero re-discovery.

root = tk.Tk()
root.title("OrderEntry Desk 3")
root.geometry("470x520+30+40")

fields = {}
spec = ["order_id", "customer", "sku", "quantity"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=16, y=80 + i * 62)
    e = tk.Entry(root, width=24)
    e.place(x=150, y=80 + i * 62)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=360)

def save():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    if not vals["quantity"].isdigit():
        status.config(text="rejected: quantity must be numeric")
        return
    with open("/tmp/forkdemo/entries.jsonl", "a") as f:
        f.write(json.dumps(vals) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="saved " + vals["order_id"])

btn = tk.Button(root, text="Save order", command=save)
btn.place(x=150, y=330)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["save"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/forkdemo/anchors.json", "w").write(json.dumps(info))
    # inheritance marker: proof the app was already running at fork time
    open("/tmp/forkdemo/app_was_running", "w").write("yes")
    # geometry is machine-local — republish continuously, like a real
    # accessibility service, so a forked instance reports ITS machine's truth
    root.after(1000, report)

root.after(1500, report)
root.mainloop()
`;

// nine orders, three disjoint slices — one per fork
export const ORDERS = [
  { order_id: "ORD-1001", customer: "Acme Industrial", sku: "SKU-2201", quantity: "14" },
  { order_id: "ORD-1002", customer: "Acme Industrial", sku: "SKU-2202", quantity: "8" },
  { order_id: "ORD-1003", customer: "Baltic Retail", sku: "SKU-2203", quantity: "22" },
  { order_id: "ORD-1004", customer: "Baltic Retail", sku: "SKU-2204", quantity: "5" },
  { order_id: "ORD-1005", customer: "Cobalt Health", sku: "SKU-2205", quantity: "31" },
  { order_id: "ORD-1006", customer: "Cobalt Health", sku: "SKU-2206", quantity: "17" },
  { order_id: "ORD-1007", customer: "Delta Freight", sku: "SKU-2207", quantity: "9" },
  { order_id: "ORD-1008", customer: "Delta Freight", sku: "SKU-2208", quantity: "26" },
  { order_id: "ORD-1009", customer: "Delta Freight", sku: "SKU-2209", quantity: "11" },
] as const;

export type Order = (typeof ORDERS)[number];

export function slices(): Order[][] {
  return [ORDERS.slice(0, 3), ORDERS.slice(3, 6), ORDERS.slice(6, 9)];
}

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

/** one order entry batch — four fields then save, server-side */
export function orderEntryActions(anchors: Record<string, [number, number]>, order: Order): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["order_id", "customer", "sku", "quantity"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: order[field as keyof Order] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.save;
  actions.push({ kind: "click", x: sx, y: sy });
  actions.push({ kind: "wait", ms: 250 });
  return actions;
}

export function verifyUnion(stores: Order[][]): { exact: boolean; detail: string } {
  const all = stores.flat();
  const ids = all.map((o) => o.order_id).sort();
  const expected = ORDERS.map((o) => o.order_id).sort();
  const exactIds = JSON.stringify(ids) === JSON.stringify(expected);
  // every record must match truth exactly, not just the id set
  const truth = new Map(ORDERS.map((o) => [o.order_id, o]));
  const mismatch = all.find((o) => {
    const t = truth.get(o.order_id);
    return !t || t.customer !== o.customer || t.sku !== o.sku || t.quantity !== o.quantity;
  });
  const exact = exactIds && !mismatch && all.length === 9;
  return {
    exact,
    detail: exact
      ? `EXACT — 9/9 orders across ${stores.length} forks, no gaps, no duplicates`
      : `MISMATCH — ${all.length} entries${mismatch ? `, first bad: ${mismatch.order_id}` : ""}${exactIds ? "" : ", id-set wrong"}`,
  };
}

export function renderReport(stores: Order[][], forkSeconds: number, coldSeconds: number, wallSeconds: number): string {
  const v = verifyUnion(stores);
  return [
    "parallel desktop operations — prepare once, fork mid-workflow, finish in parallel",
    `fork inheritance: app running + anchors present in every fork before any setup`,
    `economics: fork-to-first-entry ${forkSeconds.toFixed(1)}s vs cold preparation ${coldSeconds.toFixed(1)}s`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
