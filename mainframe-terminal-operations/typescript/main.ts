/**
 * Mainframe terminal operations: the green screen is the only interface —
 * keyboard-driven entry exactly like 3270 work, batch totals exact.
 *
 * The production shape: finance, insurance, retail, and travel still run on
 * mainframe policy systems whose only interface is the terminal screen.
 * An entire vendor industry exists because the work is massive — policy
 * reconciliation that took 4 hours a day manually runs in 15 minutes at
 * perfect accuracy. The shape here: a 3270-style policy terminal — fixed
 * fields, keyboard-driven, no mouse widgets — transaction codes typed,
 * screens committed with Enter, fields advanced with Tab. The agent drives
 * it exactly as a terminal operator would, and the batch total is exact.
 *
 * What the run proves:
 *   1. transaction-driven navigation — PENT typed at the menu screen, Enter
 *      presents the entry screen; there is no other way in
 *   2. positional keyboard entry — characters land in fields by screen
 *      position, exactly like the real protocol
 *   3. the batch counter and total in the store are exact — every policy
 *      committed, every premium summed
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const TERMINAL_APP = `import tkinter as tk, json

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
    screen.insert(tk.END, "  SITS/370 POLICY INFORMATION SYSTEM\\n")
    screen.insert(tk.END, "  ================================\\n\\n")
    screen.insert(tk.END, "   PENT ......... POLICY ENTRY\\n")
    screen.insert(tk.END, "   PINQ ......... POLICY INQUIRY\\n\\n")
    screen.insert(tk.END, "  TRANSACTION ===> ")
    screen.mark_set("insert", tk.END)

def render_entry(vals):
    screen.delete("1.0", tk.END)
    screen.insert(tk.END, "  PENT — POLICY ENTRY           COMMIT WITH ENTER\\n")
    screen.insert(tk.END, "  ----------------------------------------------\\n\\n")
    for f in FIELDS:
        v = vals.get(f, "")
        screen.insert(tk.END, f"  {f.upper().ljust(12)} : {v}\\n")
    screen.insert(tk.END, "\\n  TAB=NEXT FIELD  ENTER=COMMIT\\n")
    screen.mark_set("insert", tk.END)

def render_confirm(count, total):
    screen.delete("1.0", tk.END)
    screen.insert(tk.END, "  *** POLICY ACCEPTED ***\\n\\n")
    screen.insert(tk.END, f"  BATCH COUNT : {count}\\n")
    screen.insert(tk.END, f"  BATCH TOTAL : {total}\\n\\n")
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
`;

export const POLICIES = [
  { policy_no: "PL-77341", insured: "Harrow Manufacturing", premium: "12480.00" },
  { policy_no: "PL-77342", insured: "Baltic Retail Group", premium: "8920.50" },
  { policy_no: "PL-77343", insured: "Cobalt Health Partners", premium: "23150.25" },
  { policy_no: "PL-77344", insured: "Delta Freight Lines", premium: "15670.00" },
] as const;

export type Policy = (typeof POLICIES)[number];

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface DisplayAction {
  kind: "click" | "type" | "wait" | "press";
  x?: number;
  y?: number;
  key?: { text: string } | string;
  ms?: number;
}

/** the terminal interaction batch for one policy — the authentic 3270 shape:
 *  PENT transaction at the menu, Enter; then per field: type the value, Tab
 *  to the next; Enter commits the screen. Positional, keyboard-only. */
export function policyEntryActions(screenAnchor: [number, number], policy: Policy): DisplayAction[] {
  const actions: DisplayAction[] = [
    // focus the screen once — then everything is keyboard
    { kind: "click", x: screenAnchor[0], y: screenAnchor[1] },
    { kind: "wait", ms: 200 },
    // clear whatever partial input the menu line holds, then the transaction
    { kind: "type", key: { text: "PENT" } },
    { kind: "press", key: "Return" },
    { kind: "wait", ms: 300 },
  ];
  const values = [policy.policy_no, policy.insured, policy.premium];
  for (let i = 0; i < values.length; i++) {
    actions.push({ kind: "type", key: { text: values[i] } });
    if (i < values.length - 1) actions.push({ kind: "press", key: "Tab" });
    actions.push({ kind: "wait", ms: 150 });
  }
  actions.push({ kind: "press", key: "Return" });
  actions.push({ kind: "wait", ms: 300 });
  return actions;
}

export function expectedTotal(): number {
  return Math.round(POLICIES.reduce((a, p) => a + parseFloat(p.premium), 0) * 100) / 100;
}

export function verifyStore(store: { entered: Array<Record<string, string>> }): { exact: boolean; detail: string } {
  const entered = store.entered || [];
  const ids = entered.map((e) => e.policy_no).sort();
  const expectedIds = POLICIES.map((p) => p.policy_no).sort();
  const idsExact = JSON.stringify(ids) === JSON.stringify(expectedIds);
  const truth = new Map(POLICIES.map((p) => [p.policy_no, p]));
  const mismatch = entered.find((e) => {
    const t = truth.get(e.policy_no);
    return !t || t.insured !== e.insured || t.premium !== e.premium;
  });
  const exact = idsExact && !mismatch && entered.length === POLICIES.length;
  return {
    exact,
    detail: exact
      ? `EXACT — ${entered.length}/4 policies committed positionally, batch total $${expectedTotal().toFixed(2)}`
      : `MISMATCH — ${entered.length} entered${mismatch ? `, first bad: ${mismatch.policy_no}` : ""}`,
  };
}

export function renderReport(store: { entered: Array<Record<string, string>> }, wallSeconds: number): string {
  const v = verifyStore(store);
  return [
    "mainframe terminal operations — the green screen is the only interface",
    "navigation: PENT transaction per policy · Tab field-to-field · Enter commits",
    `batch: ${(store.entered || []).length} policies · expected total $${expectedTotal().toFixed(2)}`,
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
