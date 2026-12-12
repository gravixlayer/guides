import tkinter as tk, json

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
                f.write(json.dumps({**vals, "reason": f"{allergy} allergy"}) + "\n")
            return
    record = {**vals, "mrn": patient["mrn"]}
    with open("/tmp/ehr/orders.jsonl", "a") as f:
        f.write(json.dumps(record) + "\n")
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
