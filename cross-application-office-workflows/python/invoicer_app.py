import tkinter as tk, json

# InvoiceWriter 4 — invoices are composed here. Entry only, validated, persisted.

root = tk.Tk()
root.title("InvoiceWriter 4")
root.geometry("490x480+510+40")

fields = {}
spec = ["client", "consultant", "hours", "rate"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.title() + ":").place(x=20, y=70 + i * 64)
    e = tk.Entry(root, width=24)
    e.place(x=140, y=70 + i * 64)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=140, y=350)

def save():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        amount = float(vals["hours"]) * float(vals["rate"])
    except ValueError:
        status.config(text="rejected: hours and rate must be numeric")
        return
    with open("/tmp/of/invoices.jsonl", "a") as f:
        f.write(json.dumps({**vals, "amount": round(amount, 2)}) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="saved — total $" + f"{amount:,.2f}")

btn = tk.Button(root, text="Save invoice", command=save)
btn.place(x=140, y=320)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["save"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/of/anchors_invoicer.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
