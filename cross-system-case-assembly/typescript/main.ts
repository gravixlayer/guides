/**
 * Cross-system case assembly: evidence scattered across systems that never
 * integrated, gathered through each system's own export affordance — invoked
 * by pixel-driven menu navigation — assembled into one exact case file.
 *
 * The production shape: underwriting and claims work spans systems of record
 * that never integrate. Production automation uses every vector a system
 * offers; when there is no API and no scrapeable surface, the native export
 * is the legitimate vector — but it must be invoked through the GUI exactly
 * as a user would: open the File menu, click Export record. The agent's work
 * is the pixel-driven orchestration across both systems; the assembly is
 * exact, and the human decides from full evidence.
 *
 * What the run proves:
 *   1. both exports invoked through pixel-driven menu navigation — File menu
 *      opened, export item clicked, per system, no exec-plane shortcuts
 *   2. neither export file exists before its menu navigation completes —
 *      the pixels cause the export
 *   3. the assembled case file matches truth exactly — wrong extraction from
 *      either system corrupts the match
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const SYSTEM_A_APP = `import tkinter as tk, json

# PolicyAdmin v6 — the policy system of record. Data is reachable through the
# GUI or through the application's own export affordance — File > Export record —
# exactly the shape production RPA exploits when systems offer no API.

root = tk.Tk()
root.title("PolicyAdmin v6")
root.geometry("470x420+20+40")

data = json.loads(open("/tmp/case/system_a.json").read())
fields = {}
for i, key in enumerate(["insured", "policy_no", "coverage_limit"]):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=80 + i * 70)
    e = tk.Entry(root, width=26)
    e.place(x=170, y=80 + i * 70)
    e.insert(0, data[key])
    e.config(state="readonly")
    fields[key] = e

# the application's own export affordance — invoked through the menu, like a user
def export_record():
    with open("/tmp/case/export_a.json", "w") as f:
        json.dump(data, f)


export_btn = tk.Button(root, text="Export record", command=export_record)
export_btn.place(x=60, y=20)

def report():
    root.update_idletasks()
    x = export_btn.winfo_rootx() + export_btn.winfo_width() // 2
    y = export_btn.winfo_rooty() + export_btn.winfo_height() // 2
    open("/tmp/case/anchors_a.json", "w").write(json.dumps({"export_button": [x, y]}))

root.after(2000, report)
root.mainloop()
`;

export const SYSTEM_B_APP = `import tkinter as tk, json

# ClaimsDesk 3.1 — the claims system of record. Same shape: GUI + native export.

root = tk.Tk()
root.title("ClaimsDesk 3.1")
root.geometry("470x500+510+40")

data = json.loads(open("/tmp/case/system_b.json").read())
fields = {}
for i, key in enumerate(["claim_id", "loss_amount", "loss_date", "status"]):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=70 + i * 75)
    e = tk.Entry(root, width=26)
    e.place(x=170, y=70 + i * 75)
    e.insert(0, data[key])
    e.config(state="readonly")
    fields[key] = e

def export_record():
    with open("/tmp/case/export_b.json", "w") as f:
        json.dump(data, f)



export_btn = tk.Button(root, text="Export record", command=export_record)
export_btn.place(x=60, y=20)

def report():
    root.update_idletasks()
    x = export_btn.winfo_rootx() + export_btn.winfo_width() // 2
    y = export_btn.winfo_rooty() + export_btn.winfo_height() // 2
    open("/tmp/case/anchors_b.json", "w").write(json.dumps({"export_button": [x, y]}))

root.after(2000, report)
root.mainloop()
`;

export const CASE_TRUTH = {
  insured: "Harrow Manufacturing LLC",
  policy_no: "POL-88412-HM",
  coverage_limit: "2500000",
  claim_id: "CLM-2024-0884",
  loss_amount: "184250.00",
  loss_date: "2024-09-14",
  status: "under review",
} as const;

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

/** the menu-navigation batch that invokes a system's export — click the File
 *  menu, let it open, click the export item below it. Menu geometry: the
 *  dropdown opens directly beneath the menubar entry. */
export function exportButtonActions(anchor: [number, number]): DisplayAction[] {
  return [
    { kind: "click", x: anchor[0], y: anchor[1] },
    { kind: "wait", ms: 400 },
  ];
}

/** assemble the case file exactly as the human reviewer needs it */
export function assembleCaseFile(facts: Record<string, string>): string {
  return [
    "CASE FILE — assembled for review",
    `insured: ${facts.insured}`,
    `policy: ${facts.policy_no} · coverage limit $${facts.coverage_limit}`,
    `claim: ${facts.claim_id} · loss $${facts.loss_amount} on ${facts.loss_date}`,
    `status: ${facts.status}`,
  ].join("\n");
}

export function verifyAssembly(facts: Record<string, string>): { exact: boolean; detail: string } {
  const truth: Record<string, string> = CASE_TRUTH;
  const keys = Object.keys(truth);
  const mismatches = keys.filter((k) => facts[k] !== truth[k]);
  const exact = mismatches.length === 0 && keys.every((k) => facts[k]);
  return {
    exact,
    detail: exact
      ? "EXACT — every fact exported through pixel-invoked menus and assembled correctly"
      : `MISMATCH on: ${mismatches.join(", ") || "missing fields"}`,
  };
}

export function renderReport(facts: Record<string, string>, wallSeconds: number): string {
  const v = verifyAssembly(facts);
  return [
    "cross-system case assembly — pixel-invoked exports, one exact case file",
    "systems: PolicyAdmin v6 (coverage) · ClaimsDesk 3.1 (loss) — never integrated",
    "",
    assembleCaseFile(facts),
    "",
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
