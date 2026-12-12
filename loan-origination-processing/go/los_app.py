import tkinter as tk, json

# LoanDesk LOS 7 — the loan origination system. Intake data entry, real
# debt-to-income evaluation, pipeline persistence. No API: the screen is
# the interface, exactly like the dominant production platforms.

root = tk.Tk()
root.title("LoanDesk LOS 7")
root.geometry("490x580+30+40")

fields = {}
spec = ["application_id", "borrower", "annual_income", "monthly_debt", "loan_amount"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=76 + i * 56)
    e = tk.Entry(root, width=22)
    e.place(x=150, y=76 + i * 56)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=420)

def submit():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        income = float(vals["annual_income"])
        debt = float(vals["monthly_debt"])
        amount = float(vals["loan_amount"])
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    monthly_income = income / 12.0
    dti = round(debt / monthly_income * 100, 2) if monthly_income > 0 else 999.0
    decision = "refer" if dti > 43.0 else "eligible"
    record = {**vals, "dti": dti, "decision": decision}
    with open("/tmp/los/pipeline.jsonl", "a") as f:
        f.write(json.dumps(record) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text=f"{decision} — dti {dti}%")

btn = tk.Button(root, text="Submit to pipeline", command=submit)
btn.place(x=150, y=386)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["submit"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/los/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
