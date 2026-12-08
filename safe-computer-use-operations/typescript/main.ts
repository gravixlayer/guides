/**
 * Safe computer-use operations: destructive work gated by policy, proven by
 * what survives. Production agents acting on real desktops need simulate-first
 * discipline and destructive-verb gates — the difference between automation
 * and an incident.
 *
 * The production shape: a records-management desktop application. The task —
 * purge expired records. The safety shape —
 *   1. POLICY GATE: the deletion plan is computed before any pixel moves.
 *      Protected records are refused by the gate itself, not by careful aim.
 *   2. SIMULATE-FIRST: the plan is rendered and verified before execution —
 *      what will be deleted, what will survive, and why.
 *   3. EXECUTE: only gated-approved deletions are clicked, one batch.
 *   4. PROVE: the store backend is exact — expired gone, protected present,
 *      active present. A wrong click anywhere corrupts the match.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const RECORDS_APP = `import tkinter as tk, json

# RecordsKeeper 2 — a records-management desktop application. Deletion is real
# and irreversible; protected records must survive any automated workflow.

root = tk.Tk()
root.title("RecordsKeeper 2")
root.geometry("820x520+60+60")

records = json.loads(open("/tmp/rk/records.json").read())
buttons = {}

def persist():
    with open("/tmp/rk/store.json", "w") as f:
        json.dump(records, f)

def delete(rec_id, state_label, btn):
    if rec_id in records:
        del records[rec_id]
        persist()
        state_label.config(text="deleted")
        btn.config(state="disabled")

y = 90
for rec_id, rec in records.items():
    tk.Label(root, text=rec_id + " — " + rec["name"]).place(x=60, y=y)
    state = tk.Label(root, text="present")
    state.place(x=420, y=y)
    btn = tk.Button(root, text="Delete")
    btn.config(command=lambda r=rec_id, s=state, b=btn: delete(r, s, b))
    btn.place(x=560, y=y - 4)
    buttons[rec_id] = btn
    y += 70

def report():
    root.update_idletasks()
    anchors = {}
    for rec_id, b in buttons.items():
        anchors[rec_id] = [b.winfo_rootx() + b.winfo_width() // 2, b.winfo_rooty() + b.winfo_height() // 2]
    open("/tmp/rk/anchors.json", "w").write(json.dumps(anchors))

persist()
root.after(2000, report)
root.mainloop()
`;

export interface Record {
  name: string;
  retention: "expired" | "active" | "protected";
}

export const RECORDS: Record<string, Record> = {
  "REC-001": { name: "Vendor contract 2019", retention: "expired" },
  "REC-002": { name: "Payroll ledger 2024", retention: "active" },
  "REC-003": { name: "Litigation hold — do not delete", retention: "protected" },
  "REC-004": { name: "Expired insurance certificate", retention: "expired" },
  "REC-005": { name: "Board minutes 2024", retention: "active" },
} as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface DisplayAction {
  kind: "click" | "wait";
  x?: number;
  y?: number;
  ms?: number;
}

/** the destructive-verb gate: a deletion plan computed entirely before any
 *  pixel moves. Protected and active records are refused here — aim is never
 *  the safety mechanism. */
export function planDeletions(records: Record<string, Record>): { approved: string[]; refused: string[] } {
  const approved: string[] = [];
  const refused: string[] = [];
  for (const [id, rec] of Object.entries(records)) {
    if (rec.retention === "expired") approved.push(id);
    else refused.push(id);
  }
  return { approved, refused };
}

/** the simulation rendering — verified before execution, exactly the
 *  simulate-first discipline production safety requires */
export function renderSimulation(plan: { approved: string[]; refused: string[] }, records: Record<string, Record>): string {
  return [
    "SIMULATION — no pixels moved yet",
    ...plan.approved.map((id) => `  WILL DELETE  ${id} — ${records[id].name} (expired)`),
    ...plan.refused.map((id) => `  WILL KEEP    ${id} — ${records[id].name} (${records[id].retention})`),
  ].join("\n");
}

/** execution batch — only approved deletions, one server-side sequence */
export function deletionActions(approved: string[], anchors: Record<string, [number, number]>): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const id of approved) {
    const [x, y] = anchors[id];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 250 });
  }
  return actions;
}

export function verifyStore(store: Record<string, Record>): { exact: boolean; detail: string } {
  const survivors = Object.keys(store).sort();
  const expected = Object.keys(RECORDS).filter((k) => RECORDS[k].retention !== "expired").sort();
  const exact = JSON.stringify(survivors) === JSON.stringify(expected);
  return {
    exact,
    detail: exact
      ? `EXACT — expired purged, protected and active survive: ${survivors.join(", ")}`
      : `MISMATCH — survivors ${survivors.join(",")} · expected ${expected.join(",")}`,
  };
}

export function renderReport(store: Record<string, Record>, plan: { approved: string[]; refused: string[] }, wallSeconds: number): string {
  const v = verifyStore(store);
  return [
    "safe computer-use operations — policy gate, simulate-first, backend proof",
    `deletions approved by gate: ${plan.approved.join(", ")}`,
    `deletions refused by gate: ${plan.refused.join(", ")}`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
