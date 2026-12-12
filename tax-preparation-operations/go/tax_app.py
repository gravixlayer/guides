import tkinter as tk, json

# LedgerPro Tax 2026 — desktop tax preparation. No write API: the only way in
# is through the screen, and the CPA review gate is preserved by design —
# the software computes, the accountant signs.

root = tk.Tk()
root.title("LedgerPro Tax 2026")
root.geometry("480x560+30+40")

fields = {}
spec = ["taxpayer_id", "wages", "interest", "dividends", "withholding"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=16, y=80 + i * 58)
    e = tk.Entry(root, width=22)
    e.place(x=150, y=80 + i * 58)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=400)

def bracket_tax(income):
    # 2026-style progressive brackets, single filer — real computation
    brackets = [(11925, 0.10), (48475, 0.12), (103350, 0.22), (197300, 0.24), (250525, 0.32), (1e18, 0.35)]
    tax = 0.0
    prev = 0.0
    for cap, rate in brackets:
        if income > prev:
            tax += (min(income, cap) - prev) * rate
            prev = cap
        else:
            break
    return round(tax, 2)

def compute():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        wages = float(vals["wages"]); interest = float(vals["interest"])
        dividends = float(vals["dividends"]); withholding = float(vals["withholding"])
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    income = wages + interest + dividends
    tax = bracket_tax(income)
    balance = round(tax - withholding, 2)
    record = {**vals, "income": round(income, 2), "tax": tax, "balance": balance}
    with open("/tmp/tax/returns.jsonl", "a") as f:
        f.write(json.dumps(record) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    label = "refund" if balance < 0 else "due"
    status.config(text=f"computed — tax {tax:.2f}, {label} {abs(balance):.2f}")

btn = tk.Button(root, text="Compute return", command=compute)
btn.place(x=150, y=370)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["compute"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/tax/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
