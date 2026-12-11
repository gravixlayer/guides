import tkinter as tk, json, os

# OrderEntry Desk 3 — order records entered one at a time, validated, persisted.
# The fork shape: this application is ALREADY RUNNING with anchors published
# when the machine forks — every fork inherits the open application, the staged
# data, and the discovered anchors. Zero re-launch, zero re-discovery.

root = tk.Tk()
root.title("OrderEntry Desk 3")
root.geometry("470x520+30+40")

fields = {}
spec = ["order_id", "customer", "sku", "quantity"]
for i, key in enumerate(spec):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=16, y=80 + i * 62)
    e = tk.Entry(root, width=24)
    e.place(x=150, y=80 + i * 62)
    fields[key] = e

status = tk.Label(root, text="")
status.place(x=150, y=360)

def save():
    vals = {k: e.get() for k, e in fields.items()}
    if not all(vals.values()):
        status.config(text="rejected: all fields required")
        return
    if not vals["quantity"].isdigit():
        status.config(text="rejected: quantity must be numeric")
        return
    with open("/tmp/forkdemo/entries.jsonl", "a") as f:
        f.write(json.dumps(vals) + "\n")
    for e in fields.values():
        e.delete(0, tk.END)
    status.config(text="saved " + vals["order_id"])

btn = tk.Button(root, text="Save order", command=save)
btn.place(x=150, y=330)

def report():
    root.update_idletasks()
    info = {k: [e.winfo_rootx() + e.winfo_width() // 2, e.winfo_rooty() + e.winfo_height() // 2] for k, e in fields.items()}
    info["save"] = [btn.winfo_rootx() + btn.winfo_width() // 2, btn.winfo_rooty() + btn.winfo_height() // 2]
    open("/tmp/forkdemo/anchors.json", "w").write(json.dumps(info))
    # inheritance marker: proof the app was already running at fork time
    open("/tmp/forkdemo/app_was_running", "w").write("yes")
    # geometry is machine-local — republish continuously, like a real
    # accessibility service, so a forked instance reports ITS machine's truth
    root.after(1000, report)

root.after(1500, report)
root.mainloop()
