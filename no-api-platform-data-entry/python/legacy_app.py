import tkinter as tk, json, os

os.makedirs("/tmp/legacydb", exist_ok=True)
open("/tmp/legacydb/records.jsonl", "w").close()

root = tk.Tk()
root.title("LegacyClaims v3.2")
root.geometry("800x600+100+100")

entries = {}
for i, label in enumerate(["Claim ID", "Provider", "Amount"]):
    tk.Label(root, text=label).place(x=150, y=150 + i * 80)
    e = tk.Entry(root, width=30)
    e.place(x=280, y=150 + i * 80)
    entries[label] = e

status = tk.Label(root, text="0 records")
status.place(x=280, y=420)
count = [0]

def submit():
    rec = {k: e.get() for k, e in entries.items()}
    if not all(rec.values()):
        return
    with open("/tmp/legacydb/records.jsonl", "a") as f:
        f.write(json.dumps(rec) + "\n")
    for e in entries.values():
        e.delete(0, tk.END)
    count[0] += 1
    status.config(text=str(count[0]) + " records")

btn = tk.Button(root, text="Submit", command=submit)
btn.place(x=280, y=370)

def report_geometry():
    # the application publishes its own widget anchors once mapped — the same
    # anchors an accessibility API exposes in production RPA; the ENTRY of
    # data remains pixel-only either way
    import json as j
    info = {
        "claim_id": [entries["Claim ID"].winfo_rootx() + entries["Claim ID"].winfo_width() // 2,
                     entries["Claim ID"].winfo_rooty() + entries["Claim ID"].winfo_height() // 2],
        "provider": [entries["Provider"].winfo_rootx() + entries["Provider"].winfo_width() // 2,
                     entries["Provider"].winfo_rooty() + entries["Provider"].winfo_height() // 2],
        "amount": [entries["Amount"].winfo_rootx() + entries["Amount"].winfo_width() // 2,
                   entries["Amount"].winfo_rooty() + entries["Amount"].winfo_height() // 2],
        "submit": [btn.winfo_rootx() + btn.winfo_width() // 2,
                   btn.winfo_rooty() + btn.winfo_height() // 2],
    }
    with open("/tmp/legacydb/anchors.json", "w") as f:
        j.dump(info, f)

root.after(2000, report_geometry)
root.mainloop()
