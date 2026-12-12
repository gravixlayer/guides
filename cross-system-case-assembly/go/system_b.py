import tkinter as tk, json

# ClaimsDesk 3.1 — the claims system of record. Same shape: GUI + native export.

root = tk.Tk()
root.title("ClaimsDesk 3.1")
root.geometry("470x500+510+40")

data = json.loads(open("/tmp/case/system_b.json").read())
fields = {}
for i, key in enumerate(["claim_id", "loss_amount", "loss_date", "status"]):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=70 + i * 75)
    e = tk.Entry(root, width=26)
    e.place(x=170, y=70 + i * 75)
    e.insert(0, data[key])
    e.config(state="readonly")
    fields[key] = e

def export_record():
    with open("/tmp/case/export_b.json", "w") as f:
        json.dump(data, f)



export_btn = tk.Button(root, text="Export record", command=export_record)
export_btn.place(x=60, y=20)

def report():
    root.update_idletasks()
    x = export_btn.winfo_rootx() + export_btn.winfo_width() // 2
    y = export_btn.winfo_rooty() + export_btn.winfo_height() // 2
    open("/tmp/case/anchors_b.json", "w").write(json.dumps({"export_button": [x, y]}))

root.after(2000, report)
root.mainloop()
