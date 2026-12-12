import tkinter as tk, json

# SITS/370 — a 3270-style policy terminal. Green screen, fixed fields,
# keyboard-driven exactly like the real thing: type a transaction code,
# Enter presents the screen, Tab moves field to field, Enter commits.
# There are no per-field mouse widgets — the screen IS the interface.

root = tk.Tk()
root.title("SITS/370 Policy Terminal")
root.geometry("720x520+40+40")
root.configure(bg="#0a1a0a")

GREEN = "#33ff66"
BG = "#0a1a0a"

screen = tk.Text(root, bg=BG, fg=GREEN, insertbackground=GREEN,
                 font=("Courier", 13), width=64, height=24)
screen.place(x=20, y=20)

policies = json.loads(open("/tmp/mf/policies.json").read())
entered = []

state = {"mode": "menu", "field": 0, "values": {}}

FIELDS = ["policy_no", "insured", "premium"]

def render_menu():
    screen.delete("1.0", tk.END)
    screen.insert(tk.END, "  SITS/370 POLICY INFORMATION SYSTEM\n")
    screen.insert(tk.END, "  ================================\n\n")
    screen.insert(tk.END, "   PENT ......... POLICY ENTRY\n")
    screen.insert(tk.END, "   PINQ ......... POLICY INQUIRY\n\n")
    screen.insert(tk.END, "  TRANSACTION ===> ")
    screen.mark_set("insert", tk.END)

def render_entry(vals):
    screen.delete("1.0", tk.END)
    screen.insert(tk.END, "  PENT — POLICY ENTRY           COMMIT WITH ENTER\n")
    screen.insert(tk.END, "  ----------------------------------------------\n\n")
    for f in FIELDS:
        v = vals.get(f, "")
        screen.insert(tk.END, f"  {f.upper().ljust(12)} : {v}\n")
    screen.insert(tk.END, "\n  TAB=NEXT FIELD  ENTER=COMMIT\n")
    screen.mark_set("insert", tk.END)

def render_confirm(count, total):
    screen.delete("1.0", tk.END)
    screen.insert(tk.END, "  *** POLICY ACCEPTED ***\n\n")
    screen.insert(tk.END, f"  BATCH COUNT : {count}\n")
    screen.insert(tk.END, f"  BATCH TOTAL : {total}\n\n")
    screen.insert(tk.END, "  TRANSACTION ===> ")

def current_input():
    line = screen.get("insert linestart", "insert lineend")
    return line.split("===>")[-1].strip() if "===>" in line else ""

state["mode"] = "menu"
render_menu()

def on_enter(event):
    global entered
    if state["mode"] == "menu":
        txn = current_input().upper()
        if txn == "PENT":
            state["mode"] = "entry"
            state["field"] = 0
            state["values"] = {}
            render_entry(state["values"])
    elif state["mode"] == "entry":
        vals = state["values"]
        if len(vals) == len(FIELDS) and all(vals.values()):
            try:
                premium = float(vals["premium"])
            except ValueError:
                premium = -1
            if premium >= 0:
                entered.append(dict(vals))
                with open("/tmp/mf/store.json", "w") as fh:
                    json.dump({"entered": entered}, fh)
                total = round(sum(float(e["premium"]) for e in entered), 2)
                render_confirm(len(entered), total)
                state["mode"] = "menu"
                state["values"] = {}
            # negative premium: screen stays — the rejection is silence, like the real thing
    return "break"

def on_tab(event):
    if state["mode"] == "entry":
        state["field"] = (state["field"] + 1) % len(FIELDS)
    return "break"

# keystrokes land positionally: in entry mode printable chars append to the current field
def on_key(event):
    if state["mode"] == "menu" and len(event.char) == 1 and event.char.isprintable():
        # clicks reposition the insert cursor anywhere — input always belongs
        # on the transaction line, exactly like a real 3270 input field
        screen.mark_set("insert", tk.END)
        return  # allow default insertion at the forced position
    if state["mode"] == "entry" and len(event.char) == 1 and event.char.isprintable():
        f = FIELDS[state["field"]]
        state["values"][f] = state["values"].get(f, "") + event.char
        render_entry(state["values"])
        return "break"
    if event.keysym == "BackSpace" and state["mode"] == "entry":
        f = FIELDS[state["field"]]
        state["values"][f] = state["values"].get(f, "")[:-1]
        render_entry(state["values"])
        return "break"

screen.bind("<Return>", on_enter)
screen.bind("<Tab>", on_tab)
screen.bind("<Key>", on_key)

def report():
    root.update_idletasks()
    x = screen.winfo_rootx() + screen.winfo_width() // 2
    y = screen.winfo_rooty() + screen.winfo_height() // 2
    open("/tmp/mf/anchors.json", "w").write(json.dumps({"screen": [x, y]}))

root.after(2000, report)
root.mainloop()
