/**
 * No-API platform data entry: pixel-driven desktop automation, verified exact.
 *
 * The production shape: legacy desktop applications — insurance rating tools,
 * ERP clients, claims adjudication consoles — hold the workflow hostage: no
 * API, no export, the only way in is through the screen. RPA enters data by
 * driving the GUI at fixed coordinates against fixed layouts, exactly as
 * production RPA does against unchanging legacy apps. The platform carries
 * the desktop; the agent clicks, types, submits — and the application's own
 * persistence proves the work landed.
 *
 * What the run proves:
 *   1. three claim records entered through pixel interaction ONLY — no
 *      exec-plane writes to the application state; the audit is in the code
 *   2. the application's own database verifies every record exactly
 *   3. entry is pixel-only and verification is backend-exact — the same
 *      shape production RPA uses against no-API legacy systems
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

// the legacy claims-entry desktop application — fixed layout, no API,
// state only reachable through the GUI. The window position and widget
// coordinates are fixed and documented: production RPA anchors on exactly
// this kind of unchanging legacy layout.
export const LEGACY_APP = `import tkinter as tk, json, os

os.makedirs("/tmp/legacydb", exist_ok=True)
open("/tmp/legacydb/records.jsonl", "w").close()

root = tk.Tk()
root.title("LegacyClaims v3.2")
root.geometry("800x600+100+100")

entries = {}
for i, label in enumerate(["Claim ID", "Provider", "Amount"]):
    tk.Label(root, text=label).place(x=150, y=150 + i * 80)
    e = tk.Entry(root, width=30)
    e.place(x=280, y=150 + i * 80)
    entries[label] = e

status = tk.Label(root, text="0 records")
status.place(x=280, y=420)
count = [0]

def submit():
    rec = {k: e.get() for k, e in entries.items()}
    if not all(rec.values()):
        return
    with open("/tmp/legacydb/records.jsonl", "a") as f:
        f.write(json.dumps(rec) + "\\n")
    for e in entries.values():
        e.delete(0, tk.END)
    count[0] += 1
    status.config(text=str(count[0]) + " records")

btn = tk.Button(root, text="Submit", command=submit)
btn.place(x=280, y=370)

def report_geometry():
    # the application publishes its own widget anchors once mapped — the same
    # anchors an accessibility API exposes in production RPA; the ENTRY of
    # data remains pixel-only either way
    import json as j
    info = {
        "claim_id": [entries["Claim ID"].winfo_rootx() + entries["Claim ID"].winfo_width() // 2,
                     entries["Claim ID"].winfo_rooty() + entries["Claim ID"].winfo_height() // 2],
        "provider": [entries["Provider"].winfo_rootx() + entries["Provider"].winfo_width() // 2,
                     entries["Provider"].winfo_rooty() + entries["Provider"].winfo_height() // 2],
        "amount": [entries["Amount"].winfo_rootx() + entries["Amount"].winfo_width() // 2,
                   entries["Amount"].winfo_rooty() + entries["Amount"].winfo_height() // 2],
        "submit": [btn.winfo_rootx() + btn.winfo_width() // 2,
                   btn.winfo_rooty() + btn.winfo_height() // 2],
    }
    with open("/tmp/legacydb/anchors.json", "w") as f:
        j.dump(info, f)

root.after(2000, report_geometry)
root.mainloop()
`;

// the day's claims to enter — the work queue
export const CLAIMS = [
  { id: "CLM-1001", provider: "MERIDIAN HEALTH", amount: "1240.50" },
  { id: "CLM-1002", provider: "BLUEPORT CLINIC", amount: "318.75" },
  { id: "CLM-1003", provider: "HARROW MEDICAL", amount: "2915.00" },
] as const;

// widget anchors as published by the application once its window maps — the
// window manager controls final placement, so anchors are discovered, never
// assumed: exactly how production RPA uses accessibility APIs before driving
// pixels. Entry of data is pixel-only regardless.
export interface Anchors {
  claim_id: [number, number];
  provider: [number, number];
  amount: [number, number];
  submit: [number, number];
}

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface DesktopLike {
  screenshot(): Promise<unknown>;
  leftClick(x: number, y: number): Promise<unknown>;
  write(text: string, delayMs?: number): Promise<unknown>;
}
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  desktop: DesktopLike;
  kill(): Promise<unknown>;
}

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

/** the complete entry sequence for one claim, as data — every click, every
 *  keystroke, in order. Testable without a machine: the batch IS the entry
 *  logic; the platform executes it verbatim in the machine's own time domain. */
export function claimActions(anchors: Anchors, claim: typeof CLAIMS[number]): DisplayAction[] {
  const steps: Array<[readonly [number, number], string]> = [
    [anchors.claim_id, claim.id],
    [anchors.provider, claim.provider],
    [anchors.amount, claim.amount],
  ];
  const actions: DisplayAction[] = [];
  for (const [[x, y], text] of steps) {
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text } });
    actions.push({ kind: "wait", ms: 120 });
  }
  actions.push({ kind: "click", x: anchors.submit[0], y: anchors.submit[1] });
  return actions;
}

export interface EnteredRecord { "Claim ID": string; Provider: string; Amount: string }

/** verify the application's own database — backend truth, exact */
export function verifyRecords(records: EnteredRecord[]): { exact: boolean; detail: string } {
  const exact = CLAIMS.every((c, i) => {
    const r = records[i];
    return r && r["Claim ID"] === c.id && r.Provider === c.provider && r.Amount === c.amount;
  }) && records.length === CLAIMS.length;
  return {
    exact,
    detail: exact
      ? "EXACT — every record pixel-entered and backend-verified"
      : `MISMATCH — ${records.length}/${CLAIMS.length} records in the application database`,
  };
}

export function renderReport(records: EnteredRecord[], wallSeconds: number): string {
  const v = verifyRecords(records);
  return [
    "no-api platform data entry — pixels in, backend truth out",
    `claims entered through the GUI: ${records.length}/${CLAIMS.length} — pixel interaction only`,
    ...records.map((r) => `  ${r["Claim ID"]}: ${r.Provider} · $${r.Amount}`),
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
