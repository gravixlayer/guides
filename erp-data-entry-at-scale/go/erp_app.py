import tkinter as tk, json

# the ERP vendor-invoice entry console: five validated fields per invoice,
# batch processing — the volume work that consumes AP teams. Real duplicate
# detection: the same invoice number twice rejects.

root = tk.Tk()
root.title("ERP Console — AP invoice entry")
root.geometry("860x620+50+30")

open("/tmp/erp/invoices.jsonl", "w").close()

fields = {}
spec = ["vendor", "invoice_no", "invoice_date", "amount", "cost_center"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=60, y=60 + i * 56)
    e = tk.Entry(root, width=30)
    e.place(x=230, y=60 + i * 56)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=230, y=360)
counter = tk.Label(root, text="0 invoices posted")
counter.place(x=230, y=400)
count = [0]
seen = set()

def post():
    vals = {k: e.get().strip() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all five fields required")
        return
    try:
        amount = float(vals["amount"])
        if amount <= 0:
            raise ValueError()
    except ValueError:
        status.config(text="rejected: amount must be a positive number")
        return
    if vals["invoice_no"] in seen:
        status.config(text="rejected: duplicate invoice number")
        return
    seen.add(vals["invoice_no"])
    with open("/tmp/erp/invoices.jsonl", "a") as f:
        f.write(json.dumps({**vals, "amount": amount}) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    count[0] += 1
    counter.config(text=str(count[0]) + " invoices posted")
    status.config(text="posted")

btn = tk.Button(root, text="Post invoice", command=post)
btn.place(x=230, y=330)

def report():
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["post"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/erp/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
