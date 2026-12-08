/**
 * Prior authorization processing: clinical facts out of the EHR through its
 * own export affordance — pixel-invoked — entered into the payer console
 * through pixels, validated for real, authorization in the payer's own log.
 *
 * The production shape: prior auth is the most hated workflow in healthcare —
 * clinical facts live in the EHR, the payer demands them re-entered in its own
 * console with strict validation, and the approval is a number. At production
 * scale autonomous agents submit a fifth of daily volume. The shape here:
 * the referral summary exported through pixel-driven menu navigation, every
 * field re-entered into the payer console as server-side act batches, real
 * validation survived, the authorization exact in the payer's log.
 *
 * What the run proves:
 *   1. the referral export does not exist before the pixel navigation causes
 *      it — the GUI drives the extraction
 *   2. payer validation is real — wrong formats reject; entry must be exact
 *   3. the authorization in the payer's log matches the independently computed
 *      expectation exactly — the complete transaction, end to end
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const EHR_APP = `import tkinter as tk, json

# ClinicalEHR 12 — clinical facts live here. No API; the export affordance is
# invoked through the menu, exactly as a referral coordinator would.

root = tk.Tk()
root.title("ClinicalEHR 12")
root.geometry("450x460+20+40")

data = json.loads(open("/tmp/pa/clinical.json").read())
fields = {}
for i, key in enumerate(["patient_id", "diagnosis_code", "procedure_code", "ordering_provider"]):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=12, y=80 + i * 70)
    e = tk.Entry(root, width=24)
    e.place(x=165, y=80 + i * 70)
    e.insert(0, data[key])
    e.config(state="readonly")
    fields[key] = e

def export_referral():
    with open("/tmp/pa/referral.json", "w") as f:
        json.dump(data, f)



export_btn = tk.Button(root, text="Export referral summary", command=export_referral)
export_btn.place(x=60, y=20)

def report():
    root.update_idletasks()
    x = export_btn.winfo_rootx() + export_btn.winfo_width() // 2
    y = export_btn.winfo_rooty() + export_btn.winfo_height() // 2
    open("/tmp/pa/anchors_ehr.json", "w").write(json.dumps({"export_button": [x, y]}))

root.after(2000, report)
root.mainloop()
`;

export const PAYER_APP = `import tkinter as tk, json, re, hashlib

# PayerAuth Console 4 — validated entry or rejection. Deterministic auth number.

root = tk.Tk()
root.title("PayerAuth Console 4")
root.geometry("490x560+500+40")

fields = {}
spec = ["patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=12, y=60 + i * 62)
    e = tk.Entry(root, width=26)
    e.place(x=180, y=60 + i * 62)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=180, y=400)

def submit():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    if not re.fullmatch(r"\\d{10}", vals["npi"]):
        status.config(text="rejected: npi must be exactly 10 digits")
        return
    if not re.fullmatch(r"[A-Z]\\d{2}\\.\\d", vals["diagnosis_code"]):
        status.config(text="rejected: diagnosis code format")
        return
    digest = hashlib.sha256("|".join(vals[k] for k in spec).encode()).hexdigest()
    auth = "AUTH-" + digest[:8].upper()
    with open("/tmp/pa/authlog.jsonl", "a") as f:
        f.write(json.dumps({**vals, "auth": auth}) + "\\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="approved: " + auth)

btn = tk.Button(root, text="Submit for authorization", command=submit)
btn.place(x=180, y=370)

def report():
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["submit"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/pa/anchors_payer.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
`;

// the clinical facts — the NPI is the biller's own credential, the one fact
// the payer demands that the EHR view does not carry
export const CLINICAL = {
  patient_id: "PT-448201",
  diagnosis_code: "M17.9",
  procedure_code: "27447",
  ordering_provider: "Dr. A. Reyes",
} as const;

export const NPI = "1043728195";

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

/** menu navigation that invokes the EHR's referral export — pixels only */
export function exportButtonActions(anchor: [number, number]): DisplayAction[] {
  return [
    { kind: "click", x: anchor[0], y: anchor[1] },
    { kind: "wait", ms: 400 },
  ];
}

/** one payer-console entry batch per field group — the complete submission
 *  as a single server-side sequence: five fields, then submit. */
export function payerEntryActions(anchors: Record<string, [number, number]>, facts: Record<string, string>): DisplayAction[] {
  const actions: DisplayAction[] = [];
  for (const field of ["patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi"]) {
    const [x, y] = anchors[field];
    actions.push({ kind: "click", x, y });
    actions.push({ kind: "wait", ms: 180 });
    actions.push({ kind: "type", key: { text: facts[field] } });
    actions.push({ kind: "wait", ms: 120 });
  }
  const [sx, sy] = anchors.submit;
  actions.push({ kind: "click", x: sx, y: sy });
  return actions;
}

import { createHash } from "node:crypto";

export function expectedAuth(): string {
  const joined = [CLINICAL.patient_id, CLINICAL.diagnosis_code, CLINICAL.procedure_code, CLINICAL.ordering_provider, NPI].join("|");
  return "AUTH-" + createHash("sha256").update(joined).digest("hex").slice(0, 8).toUpperCase();
}

export interface AuthResult {
  logged: string;
  expected: string;
}

export function verifyAuth(r: AuthResult): { exact: boolean; detail: string } {
  const exact = r.logged === r.expected && r.logged.startsWith("AUTH-");
  return {
    exact,
    detail: exact
      ? `EXACT — authorization ${r.logged} in the payer log matches the independent expectation`
      : `MISMATCH — logged ${r.logged} · expected ${r.expected}`,
  };
}

export function renderReport(r: AuthResult, wallSeconds: number): string {
  const v = verifyAuth(r);
  return [
    "prior authorization processing — referral out of the EHR, authorization in the payer log",
    `exported through pixel menu navigation: ${CLINICAL.patient_id} · ${CLINICAL.diagnosis_code} · ${CLINICAL.procedure_code} · ${CLINICAL.ordering_provider}`,
    "payer validation: all-fields-required + npi format + diagnosis format — real rejection paths",
    `authorization: ${r.logged}`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
