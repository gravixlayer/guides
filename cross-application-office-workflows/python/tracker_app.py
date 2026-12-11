import tkinter as tk, json

# TimeTracker Pro — billable hours live here, desktop-native, no export API
# beyond its own CSV affordance.

root = tk.Tk()
root.title("TimeTracker Pro")
root.geometry("470x440+20+40")

data = json.loads(open("/tmp/of/hours.json").read())
tree_frame = tk.Frame(root)
tree_frame.place(x=30, y=70)

y = 70
for row in data:
    tk.Label(root, text=f"{row['consultant']} · {row['client']} · {row['hours']}h · ${row['rate']}/h").place(x=30, y=y)
    y += 52

def export_csv():
    with open("/tmp/of/hours_export.csv", "w") as f:
        f.write("consultant,client,hours,rate\n")
        for row in data:
            f.write(f"{row['consultant']},{row['client']},{row['hours']},{row['rate']}\n")

btn = tk.Button(root, text="Export CSV", command=export_csv)
btn.place(x=30, y=20)

def report():
    root.update_idletasks()
    x = btn.winfo_rootx() + btn.winfo_width() // 2
    y2 = btn.winfo_rooty() + btn.winfo_height() // 2
    open("/tmp/of/anchors_tracker.json", "w").write(json.dumps({"export_button": [x, y2]}))

root.after(2000, report)
root.mainloop()
