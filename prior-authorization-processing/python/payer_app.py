import tkinter as tk, json, re, hashlib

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
    if not re.fullmatch(r"\d{10}", vals["npi"]):
        status.config(text="rejected: npi must be exactly 10 digits")
        return
    if not re.fullmatch(r"[A-Z]\d{2}\.\d", vals["diagnosis_code"]):
        status.config(text="rejected: diagnosis code format")
        return
    digest = hashlib.sha256("|".join(vals[k] for k in spec).encode()).hexdigest()
    auth = "AUTH-" + digest[:8].upper()
    with open("/tmp/pa/authlog.jsonl", "a") as f:
        f.write(json.dumps({**vals, "auth": auth}) + "\n")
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
