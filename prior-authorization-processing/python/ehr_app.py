import tkinter as tk, json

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
