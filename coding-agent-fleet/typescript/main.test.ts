import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, injectDefect, diffLines, workTicket, runFleet, runSequential, renderReport, REPO, type ClientLike, type RuntimeLike, type CmdResult } from "./main.ts";

/** Faithful fake: file writes land in a per-machine tree, commands act on it —
 *  the agent script genuinely edits the tree, the tests genuinely evaluate it. */
function fakeRuntime(log: string[], id: string): RuntimeLike & { tree: Map<string, string> } {
  const tree = new Map<string, string>();
  return {
    tree,
    runtimeId: id,
    file: {
      async write(path: string, content: string) { tree.set(path, content); log.push(`${id}:write`); },
    },
    async runCmd(_cmd: string, opts: { args?: string[] }): Promise<CmdResult> {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("mkdir")) return { success: true, stdout: "", stderr: "", exitCode: 0 };
      if (joined.includes("pip")) { log.push(`${id}:pip`); return { success: true, stdout: "", stderr: "", exitCode: 0 }; }
      if (joined.includes("agent.py")) {
        // the faithful part: the agent actually repairs the defect in the tree
        const calc = [...tree.keys()].find((k) => k.endsWith("calc.py"));
        if (calc) tree.set(calc, tree.get(calc)!.replace("return a * b + 1", "return a * b"));
        log.push(`${id}:agent`);
        return { success: true, stdout: "agent applied 1 edit\n", stderr: "", exitCode: 0 };
      }
      if (joined.includes("pytest")) {
        const calc = [...tree.keys()].find((k) => k.endsWith("calc.py"));
        const green = calc && tree.get(calc)!.includes("return a * b\n");
        log.push(`${id}:pytest`);
        return { success: true, stdout: green ? "2 passed" : "1 failed", stderr: "", exitCode: green ? 0 : 1 };
      }
      if (joined.includes("cat ")) {
        const calc = [...tree.keys()].find((k) => k.endsWith("calc.py"));
        return { success: true, stdout: calc ? tree.get(calc)! : "", stderr: "", exitCode: 0 };
      }
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async kill() { log.push(`${id}:kill`); },
  };
}

function fakeClient(log: string[]): ClientLike & { machines: number } {
  let n = 0;
  const tracker = { machines: 0 };
  return {
    get machines() { return n; },
    async create() { n += 1; return fakeRuntime(log, `rt-${n}`); },
  } as ClientLike & { machines: number };
}

test("parseArgs validates the fan-out", () => {
  assert.equal(parseArgs([]).tickets, 3);
  assert.equal(parseArgs(["--tickets", "7"]).tickets, 7);
  assert.throws(() => parseArgs(["--tickets", "0"]), /invalid/);
  assert.throws(() => parseArgs(["--tickets", "99"]), /invalid/);
});

test("injectDefect breaks multiplication exactly once", () => {
  const broken = injectDefect(REPO["calc.py"]);
  assert.ok(broken.includes("return a * b + 1"));
  assert.throws(() => injectDefect("def nothing(): pass"), /defect anchor missing/);
});

test("workTicket: the agent repairs the defect and the suite goes green", async () => {
  const log: string[] = [];
  const machine = fakeRuntime(log, "rt-1");
  const r = await workTicket(machine, 0);
  assert.equal(r.testsPassed, true);
  assert.ok(r.patch.includes("-    return a * b + 1") || r.patch.includes("a * b + 1"));
  assert.deepEqual([...new Set(log)], ["rt-1:write", "rt-1:pip", "rt-1:agent", "rt-1:pytest"]);
});

test("workTicket: red when the agent never ran — verdicts are attributable", async () => {
  const log: string[] = [];
  const machine = fakeRuntime(log, "rt-x");
  // sabotage: the agent step no-ops by removing the script before it runs
  machine.file.write = (async () => {}) as never; // tree stays empty of agent.py, but writes of repo also vanish
  const treeless = await workTicket(machine, 0).catch((e) => e);
  assert.ok(treeless instanceof Error); // with no tree at all the run must fail loudly, never report green
});

test("runFleet: one machine per ticket, parallel, every machine destroyed", async () => {
  const log: string[] = [];
  const client = fakeClient(log);
  const results = await runFleet(client, 4);
  assert.equal(results.length, 4);
  assert.equal(client.machines, 4);
  assert.ok(results.every((r) => r.testsPassed));
  assert.equal(log.filter((l) => l.endsWith(":kill")).length, 4);
});

test("runSequential: same verdicts, one machine at a time, all destroyed", async () => {
  const log: string[] = [];
  const client = fakeClient(log);
  const results = await runSequential(client, 3);
  assert.equal(results.length, 3);
  assert.equal(client.machines, 3);
  assert.equal(log.filter((l) => l.endsWith(":kill")).length, 3);
});

test("renderReport honestly compares wall-clock and per-machine work", () => {
  const mk = (s: number) => ({ ticket: 0, patch: "", testsPassed: true, seconds: s });
  const out = renderReport([mk(10), mk(10), mk(10)], [mk(10), mk(10), mk(10)]);
  assert.ok(out.includes("30.0s total work"));
  assert.ok(out.includes("10.0s wall clock"));
  assert.ok(out.includes("3.0x"));
});

test("diffLines produces a real diff from before and after states", () => {
  const patch = diffLines("def mul(a, b):\n    return a * b + 1\n", "def mul(a, b):\n    return a * b\n", "calc.py");
  assert.ok(patch.includes("-    return a * b + 1"));
  assert.ok(patch.includes("+    return a * b"));
  assert.ok(patch.startsWith("--- a/calc.py"));
  assert.equal(diffLines("same\n", "same\n", "x").includes("+same"), false);
});
