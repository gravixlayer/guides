import tkinter as tk, json

# RecordsKeeper 2 — a records-management desktop application. Deletion is real
# and irreversible; protected records must survive any automated workflow.

root = tk.Tk()
root.title("RecordsKeeper 2")
root.geometry("820x520+60+60")

records = json.loads(open("/tmp/rk/records.json").read())
buttons = {}

def persist():
    with open("/tmp/rk/store.json", "w") as f:
        json.dump(records, f)

def delete(rec_id, state_label, btn):
    if rec_id in records:
        del records[rec_id]
        persist()
        state_label.config(text="deleted")
        btn.config(state="disabled")

y = 90
for rec_id, rec in records.items():
    tk.Label(root, text=rec_id + " — " + rec["name"]).place(x=60, y=y)
    state = tk.Label(root, text="present")
    state.place(x=420, y=y)
    btn = tk.Button(root, text="Delete")
    btn.config(command=lambda r=rec_id, s=state, b=btn: delete(r, s, b))
    btn.place(x=560, y=y - 4)
    buttons[rec_id] = btn
    y += 70

def report():
    root.update_idletasks()
    anchors = {}
    for rec_id, b in buttons.items():
        anchors[rec_id] = [b.winfo_rootx() + b.winfo_width() // 2, b.winfo_rooty() + b.winfo_height() // 2]
    open("/tmp/rk/anchors.json", "w").write(json.dumps(anchors))

persist()
root.after(2000, report)
root.mainloop()
