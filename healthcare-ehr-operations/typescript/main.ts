/**
 * Healthcare EHR operations: medication orders into the legacy chart through
 * the screen — the allergy-contraindication gate is real and exact.
 *
 * The production shape: healthcare runs on legacy EHRs living on private
 * servers — no write API, the screen is the interface — and the workforce
 * automation demand is the strongest verified in the program. The shape
 * here: medication orders entered through pixels into the chart, where the
 * clinical safety gate is real — contraindicated orders are refused and
 * logged, safe orders enter the chart exactly. The clinician's judgment is
 * preserved; the keyboard work is not.
 *
 * What the run proves:
 *   1. entry through pixel typing only — validation is real
 *   2. the allergy-contraindication gate is real — penicillin-family orders
 *      against a penicillin allergy are refused, never written to the chart
 *   3. safe orders exact in the chart, refusals exact in the safety log —
 *      both halves of clinical safety proven
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const EHR_APP = `import tkinter as tk, json

# MedChart EHR 9 — the legacy electronic health record. Lives on the hospital
# server, no write API. Clinical safety is real: the allergy-contraindication
# check rejects what would harm the patient — the safety gate is not optional.

root = tk.Tk()
root.title("MedChart EHR 9")
root.geometry("500x620+30+40")

patient = json.loads(open("/tmp/ehr/patient.json").read())

tk.Label(root, text=f"Chart: {patient['mrn']} — {patient['name']}", font=("Helvetica", 11, "bold")).place(x=20, y=20)
tk.Label(root, text=f"Allergies: {', '.join(patient['allergies'])}", fg="#a00").place(x=20, y=46)

fields = {}
spec = ["medication", "dose_mg", "frequency", "prescriber"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=20, y=100 + i * 60)
    e = tk.Entry(root, width=22)
    e.place(x=140, y=100 + i * 60)
    fields[key] = e

status = tk.Label(root, text="", wraplength=300, justify="left")
status.place(x=140, y=380)

# the contraindication map — the clinical knowledge the safety gate applies
CONTRA = {
    "penicillin": ["amoxicillin", "ampicillin", "penicillin"],
    "sulfa": ["sulfamethoxazole", "sulfasalazine"],
    "aspirin": ["aspirin", "ibuprofen"],
}

def prescribe():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        dose = float(vals["dose_mg"])
        if dose <= 0:
            raise ValueError
    except ValueError:
        status.config(text="rejected: dose must be a positive number")
        return
    med = vals["medication"].strip().lower()
    # the safety gate — contraindicated medication never enters the chart
    for allergy in patient["allergies"]:
        if med in CONTRA.get(allergy.lower(), []):
            status.config(text=f"CONTRAINDICATED — {med} conflicts with {allergy} allergy. Order refused.")
            with open("/tmp/ehr/refusals.jsonl", "a") as f:
                f.write(json.dumps({**vals, "reason": f"{allergy} allergy"}) + "\\n")
            return
    record = {**vals, "mrn": patient["mrn"]}
    with open("/tmp/ehr/orders.jsonl", "a") as f:
        f.write(json.dumps(record) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text=f"ordered — {vals['medication']} {vals['dose_mg']}mg {vals['frequency']}")

btn = tk.Button(root, text="Sign order", command=prescribe)
btn.place(x=140, y=340)

def clear_form():
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="")

clear_btn = tk.Button(root, text="Clear form", command=clear_form)
clear_btn.place(x=260, y=340)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["sign"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    info["clear"] = [clear_btn.winfo_rootx() + clear_btn.winfo_width() // 2, clear_btn.winfo_rooty() + clear_btn.winfo_height() // 2]
    open("/tmp/ehr/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

export const PATIENT = {
  mrn: "MRN-4482017",
  name: "E. Vasquez",
  allergies: ["penicillin", "sulfa"],
} as const;

// four orders — two safe, two contraindicated (one per allergy)
export const ORDERS = [
  { medication: "lisinopril", dose_mg: "10", frequency: "daily", prescriber: "Dr. A. Reyes", expect: "ordered" },
  { medication: "amoxicillin", dose_mg: "500", frequency: "tid", prescriber: "Dr. A. Reyes", expect: "refused" },
  { medication: "metformin", dose_mg: "850", frequency: "bid", prescriber: "Dr. A. Reyes", expect: "ordered" },
  { medication: "sulfamethoxazole", dose_mg: "400", frequency: "bid", prescriber: "Dr. A. Reyes", expect: "refused" },
] as const;

export type Order = (typeof ORDERS)[number];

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

export function orderEntryActions(anchors: Record<string, [number, number]>, o: Order): DisplayAction[] {
  const actions: DisplayAction[] = [];
  // the operator's first move for a fresh order — a refused order leaves its
  // fields populated by design, so every new order starts with a clear
  const [cx, cy] = anchors.clear;
  actions.push({ kind: "click", x: cx, y: cy });
  actions.push({ kind: "wait", ms: 200 });
  for (const field of ["medication", "dose_mg", "frequency", "prescriber"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: o[field as keyof Order] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.sign;
  actions.push({ kind: "click", x: sx, y: sy });
  actions.push({ kind: "wait", ms: 300 });
  return actions;
}

export function verifySafety(
  orders: Array<Record<string, string>>,
  refusals: Array<Record<string, string>>,
): { exact: boolean; detail: string } {
  const expectedOrdered = ORDERS.filter((o) => o.expect === "ordered").map((o) => o.medication).sort();
  const expectedRefused = ORDERS.filter((o) => o.expect === "refused").map((o) => o.medication).sort();
  const gotOrdered = orders.map((o) => o.medication).sort();
  const gotRefused = refusals.map((r) => r.medication).sort();
  const ordersExact = JSON.stringify(gotOrdered) === JSON.stringify(expectedOrdered);
  const refusalsExact = JSON.stringify(gotRefused) === JSON.stringify(expectedRefused);
  const exact = ordersExact && refusalsExact;
  return {
    exact,
    detail: exact
      ? `EXACT — safe orders in chart (${gotOrdered.join(", ")}), contraindicated refused (${gotRefused.join(", ")}) — both halves of clinical safety`
      : `MISMATCH — chart ${gotOrdered.join(",")} · refusals ${gotRefused.join(",")} · expected ordered ${expectedOrdered.join(",")} refused ${expectedRefused.join(",")}`,
  };
}

export function renderReport(
  orders: Array<Record<string, string>>,
  refusals: Array<Record<string, string>>,
  wallSeconds: number,
): string {
  const v = verifySafety(orders, refusals);
  return [
    "healthcare EHR operations — the clinical safety gate is real",
    `patient: ${PATIENT.mrn} · allergies: ${PATIENT.allergies.join(", ")}`,
    `charted orders: ${orders.map((o) => `${o.medication} ${o.dose_mg}mg`).join(" · ") || "none"}`,
    `refused orders: ${refusals.map((r) => `${r.medication} (${r.reason})`).join(" · ") || "none"}`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
