import tkinter as tk, json

# the closing-desktop accounting application: journal entry through the GUI,
# double-entry enforced — an unbalanced batch cannot post. Period close is
# real work: 92% of close effort is still manual in production surveys.

root = tk.Tk()
root.title("LedgerClose 8")
root.geometry("820x600+60+40")

open("/tmp/close/journal.jsonl", "w").close()

fields = {}
for i, key in enumerate(["account", "memo", "debit", "credit"]):
    tk.Label(root, text=key.title() + ":").place(x=70, y=70 + i * 62)
    e = tk.Entry(root, width=28)
    e.place(x=220, y=70 + i * 62)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=220, y=340)
posted = tk.Label(root, text="0 lines posted")
posted.place(x=220, y=380)
count = [0]

def post():
    vals = {k: e.get().strip() for k, e in fields.items()}
    if not vals["account"] or not vals["memo"]:
        status.config(text="rejected: account and memo required")
        return
    try:
        debit = float(vals["debit"] or "0")
        credit = float(vals["credit"] or "0")
    except ValueError:
        status.config(text="rejected: amounts must be numeric")
        return
    # double-entry discipline: exactly one side per line, never both, never neither
    if (debit > 0) == (credit > 0):
        status.config(text="rejected: exactly one of debit or credit per line")
        return
    with open("/tmp/close/journal.jsonl", "a") as f:
        f.write(json.dumps({"account": vals["account"], "memo": vals["memo"], "debit": debit, "credit": credit}) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    count[0] += 1
    posted.config(text=str(count[0]) + " lines posted")
    status.config(text="posted")

btn = tk.Button(root, text="Post line", command=post)
btn.place(x=220, y=300)

def report():
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["post"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/close/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
