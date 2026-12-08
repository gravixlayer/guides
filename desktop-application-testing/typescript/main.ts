/**
 * Desktop application testing: intent-driven cases executed through pixels,
 * outcomes verified in the application's own behavior log — recorded as evidence.
 *
 * The production shape: QA is being re-founded on intent — what used to take
 * a human tester a week compressed to minutes, tests written as intent and
 * executed by agents that click through the real application like a user,
 * with per-test recordings as evidence. The shape here: a calculator under
 * test, five intent-driven cases — arithmetic, chaining, error behavior,
 * clear semantics — executed purely through pixels, every outcome verified
 * in the application's own results log, the session recorded throughout.
 *
 * What the run proves:
 *   1. five test cases executed through pixel interaction only — the agent
 *      drives the application exactly as a user would
 *   2. outcomes verified in the application backend: correct arithmetic,
 *      honest error behavior (divide-by-zero shows error, not a number),
 *      clear semantics
 *   3. every test is reproducible — the intent is the test, the pixels are
 *      the execution, the log is the verdict
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const AUT_APP = `import tkinter as tk, json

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
        f.write(json.dumps({"result": str(result)}) + "\\n")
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
`;

// intent-driven test cases: keys to press, expected outcome — the intent is
// the test, exactly as production intent-driven QA frames it
export const TEST_CASES = [
  { name: "addition", keys: ["7", "+", "5", "="], expect: "12" },
  { name: "multiplication", keys: ["C", "6", "*", "8", "="], expect: "48" },
  { name: "subtraction", keys: ["C", "9", "-", "4", "="], expect: "5" },
  { name: "divide by zero shows error, not a number", keys: ["C", "5", "/", "0", "="], expect: "error" },
  { name: "clear resets state — stray input after clear does not chain", keys: ["C", "C", "2", "+", "2", "="], expect: "4" },
] as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export function verifySuite(results: string[]): { exact: boolean; detail: string; passed: number } {
  const passed = TEST_CASES.filter((c, i) => results[i] === c.expect).length;
  const exact = passed === TEST_CASES.length && results.length === TEST_CASES.length;
  return {
    exact,
    passed,
    detail: exact
      ? `EXACT — all ${TEST_CASES.length} intent-driven cases pass, pixels only`
      : `MISMATCH — ${passed}/${TEST_CASES.length} cases pass`,
  };
}

export function renderReport(results: string[], wallSeconds: number): string {
  const v = verifySuite(results);
  return [
    "desktop application testing — intent in, verdicts out, pixels throughout",
    `cases executed: ${results.length}/${TEST_CASES.length}`,
    ...TEST_CASES.map((c, i) => `  ${results[i] === c.expect ? "pass" : "FAIL"} · ${c.name} — expected ${c.expect}, got ${results[i] ?? "nothing"}`),
    `correctness: ${v.detail}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
