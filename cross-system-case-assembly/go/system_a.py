import tkinter as tk, json

# PolicyAdmin v6 — the policy system of record. Data is reachable through the
# GUI or through the application's own export affordance — File > Export record —
# exactly the shape production RPA exploits when systems offer no API.

root = tk.Tk()
root.title("PolicyAdmin v6")
root.geometry("470x420+20+40")

data = json.loads(open("/tmp/case/system_a.json").read())
fields = {}
for i, key in enumerate(["insured", "policy_no", "coverage_limit"]):
    tk.Label(root, text=key.replace("_", " ").title() + ":").place(x=14, y=80 + i * 70)
    e = tk.Entry(root, width=26)
    e.place(x=170, y=80 + i * 70)
    e.insert(0, data[key])
    e.config(state="readonly")
    fields[key] = e

# the application's own export affordance — invoked through the menu, like a user
def export_record():
    with open("/tmp/case/export_a.json", "w") as f:
        json.dump(data, f)


export_btn = tk.Button(root, text="Export record", command=export_record)
export_btn.place(x=60, y=20)

def report():
    root.update_idletasks()
    x = export_btn.winfo_rootx() + export_btn.winfo_width() // 2
    y = export_btn.winfo_rooty() + export_btn.winfo_height() // 2
    open("/tmp/case/anchors_a.json", "w").write(json.dumps({"export_button": [x, y]}))

root.after(2000, report)
root.mainloop()
