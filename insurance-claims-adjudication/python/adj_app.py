import tkinter as tk, json

# ClaimDesk Examiner 5 — the adjudication platform examiners actually work in.
# Coverage verification, deductible application, payment computation.
# No API: the examiner works the screen.

root = tk.Tk()
root.title("ClaimDesk Examiner 5")
root.geometry("500x600+30+40")

fields = {}
spec = ["claim_id", "policy_no", "loss_amount", "deductible", "coverage_limit"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=12, y=72 + i * 54)
    e = tk.Entry(root, width=22)
    e.place(x=150, y=72 + i * 54)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=430)

def adjudicate():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    try:
        loss = float(vals["loss_amount"])
        deductible = float(vals["deductible"])
        limit = float(vals["coverage_limit"])
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    # real adjudication, three clean cases:
    #   loss within deductible      -> denied, payment zero
    #   loss above deductible, net  -> approved at net, unless the net exceeds
    #   within limit                   the limit — then partial at the cap
    if loss <= deductible:
        payment = 0.0
        outcome = "denied"
    else:
        net = loss - deductible
        if net > limit:
            payment = round(limit, 2)
            outcome = "partial"
        else:
            payment = round(net, 2)
            outcome = "approved"
    record = {**vals, "payment": payment, "outcome": outcome}
    with open("/tmp/adj/decisions.jsonl", "a") as f:
        f.write(json.dumps(record) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text=f"{outcome} — payment {payment:.2f}")

btn = tk.Button(root, text="Adjudicate", command=adjudicate)
btn.place(x=150, y=398)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["adjudicate"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/adj/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
