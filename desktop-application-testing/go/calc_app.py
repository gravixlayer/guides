import tkinter as tk, json

# application under test — a desktop calculator. Real behavior: arithmetic
# correct, clear works, divide-by-zero shows an error state rather than a value.

root = tk.Tk()
root.title("CalcDesk 2")
root.geometry("420x520+80+60")

display = tk.Entry(root, width=22, justify="right")
display.place(x=60, y=40)
state = {"acc": None, "op": None, "fresh": True}

open("/tmp/aut/results.jsonl", "w").close()

def press_digit(d):
    if state["fresh"]:
        display.delete(0, tk.END)
        state["fresh"] = False
    display.insert(tk.END, str(d))

def press_op(op):
    try:
        state["acc"] = float(display.get())
    except ValueError:
        return
    state["op"] = op
    state["fresh"] = True

def press_eq():
    try:
        cur = float(display.get())
    except ValueError:
        return
    acc, op = state["acc"], state["op"]
    if acc is None or op is None:
        return
    if op == "/" and cur == 0:
        display.delete(0, tk.END)
        display.insert(0, "error")
        result = "error"
    else:
        result = {"+": acc + cur, "-": acc - cur, "*": acc * cur, "/": acc / cur}[op]
        if result == int(result):
            result = int(result)
        display.delete(0, tk.END)
        display.insert(0, str(result))
    with open("/tmp/aut/results.jsonl", "a") as f:
        f.write(json.dumps({"result": str(result)}) + "\n")
    state["acc"], state["op"], state["fresh"] = None, None, True

def press_clear():
    display.delete(0, tk.END)
    state["acc"], state["op"], state["fresh"] = None, None, True

buttons = {}
layout = [("7", 0, 0), ("8", 0, 1), ("9", 0, 2), ("/", 0, 3),
          ("4", 1, 0), ("5", 1, 1), ("6", 1, 2), ("*", 1, 3),
          ("1", 2, 0), ("2", 2, 1), ("3", 2, 2), ("-", 2, 3),
          ("0", 3, 0), ("C", 3, 1), ("=", 3, 2), ("+", 3, 3)]
for label, row, col in layout:
    if label.isdigit():
        cmd = (lambda d=label: press_digit(d))
    elif label == "C":
        cmd = press_clear
    elif label == "=":
        cmd = press_eq
    else:
        cmd = (lambda o=label: press_op(o))
    b = tk.Button(root, text=label, width=5, command=cmd)
    b.place(x=60 + col * 78, y=110 + row * 88)
    buttons[label] = b

def report():
    info = {}
    for label, b in buttons.items():
        info[label] = [b.winfo_rootx() + b.winfo_width() // 2, b.winfo_rooty() + b.winfo_height() // 2]
    info["display"] = [display.winfo_rootx() + display.winfo_width() // 2, display.winfo_rooty() + display.winfo_height() // 2]
    open("/tmp/aut/anchors.json", "w").write(json.dumps(info))

root.after(2000, report)
root.mainloop()
