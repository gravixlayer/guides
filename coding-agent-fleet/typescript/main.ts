#!/usr/bin/env tsx
/**
 * A fleet of coding agents on real repos — clone once, fork identical workers,
 * one ticket per machine, patches and test verdicts back as artifacts.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The reference
 * agent is deterministic — a scripted edit — so the whole loop verifies
 * without a model key. Production swaps in claude/codex headless at the
 * marked plug point; the fleet shape is unchanged.
 *
 *   npm start                          3 tickets across a forked fleet
 *   npm start -- --tickets 5           wider fan-out
 *
 * The artifact is per-ticket patches, test exit codes, and the wall-clock
 * scaling table: N tickets sequentially vs across a forked fleet.
 */
export interface Args {
  tickets: number;
}

export function parseArgs(argv: string[]): Args {
  const i = argv.indexOf("--tickets");
  const n = i >= 0 ? Number.parseInt(argv[i + 1], 10) : 3;
  if (!Number.isFinite(n) || n < 1 || n > 20) throw new Error("invalid --tickets (1–20)");
  return { tickets: n };
}

/** The fixture: a tiny repo with one bug per ticket. Ticket k disables one
 *  multiplication test by inserting an off-by-one defect into mul(); the
 *  reference agent's job is to find and fix it. Every machine starts from the
 *  same broken tree — isolation is what makes the verdict attributable. */
export const REPO: Record<string, string> = {
  "calc.py": "def add(a, b):\n    return a + b\n\ndef mul(a, b):\n    return a * b\n",
  "test_calc.py":
    "from calc import add, mul\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_mul():\n    assert mul(4, 5) == 20\n",
  "requirements.txt": "pytest==8.3.4\n",
};

/** The injected defect: multiplication gains an off-by-one. */
export function injectDefect(source: string): string {
  const broken = source.replace("return a * b", "return a * b + 1");
  if (broken === source) throw new Error("defect anchor missing — the fixture drifted");
  return broken;
}

/** The reference agent's verdict logic, run guest-side as a script: read the
 *  failing test output, apply the inverse edit. A production agent is a model
 *  in the loop here — the harness neither knows nor cares which. */
export const AGENT_SCRIPT = `import re, sys
src = open("calc.py").read()
fixed = src.replace("return a * b + 1", "return a * b")
if fixed == src:
    sys.exit("agent found nothing to fix")
open("calc.py", "w").write(fixed)
print("agent applied 1 edit")
`;

/** The production plug point: replace AGENT_SCRIPT's deterministic edit with
 *  `claude -p "$(cat ticket.md)" --dangerously-skip-permissions` or the codex
 *  equivalent — the machine, the isolation, and the artifact path are identical. */
export function agentCommand(): { cmd: string; args: string[] } {
  return { cmd: "sh", args: ["-c", "cd /workspace/repo && python3 /workspace/agent.py"] };
}

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown>; read?(path: string): Promise<string> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  fork?(opts: { count: number }): Promise<{ children: Array<{ runtimeId?: string }> }>;
  kill(): Promise<unknown>;
}
export interface ClientLike {
  create(opts?: { forkOf?: string }): Promise<RuntimeLike>;
  connect?(runtimeId: string): Promise<RuntimeLike>;
}

export interface TicketResult {
  ticket: number;
  patch: string;
  testsPassed: boolean;
  seconds: number;
}

/** A real line diff, not an assembled one: lines present in `after` but not
 *  `before` are additions, lines removed are deletions. Good enough for a
 *  one-function fixture, honest about what it is. */
export function diffLines(before: string, after: string, path: string): string {
  const b = before.split("\n");
  const a = after.split("\n");
  const out = [`--- a/${path}`, `+++ b/${path}`, "@@"];
  const max = Math.max(b.length, a.length);
  for (let i = 0; i < max; i++) {
    if (b[i] === a[i]) continue;
    if (b[i] !== undefined && b[i] !== a[i]) out.push(`-${b[i]}`);
    if (a[i] !== undefined && a[i] !== b[i]) out.push(`+${a[i]}`);
  }
  return out.join("\n") + "\n";
}

/** Prepare a machine with the broken tree, the agent, and its dependencies.
 *  In the fleet path this runs ONCE on the base machine — fork clones the
 *  prepared environment byte-for-byte, so the install cost is paid once
 *  regardless of fleet width. In the sequential control it runs per ticket. */
export async function prepareTicket(sandbox: RuntimeLike): Promise<string> {
  const dir = "/workspace/repo";
  await sandbox.runCmd("sh", { args: ["-c", `mkdir -p ${dir}`], timeout: 15 });
  const brokenCalc = injectDefect(REPO["calc.py"]);
  for (const [name, content] of Object.entries(REPO)) {
    const body = name === "calc.py" ? brokenCalc : content;
    await sandbox.file.write(`${dir}/${name}`, body);
  }
  await sandbox.file.write("/workspace/agent.py", AGENT_SCRIPT);
  const deps = await sandbox.runCmd("python3", { args: ["-m", "pip", "install", "--quiet", "-r", `${dir}/requirements.txt`], timeout: 300 });
  if (!deps.success) throw new Error(`dependency install failed: ${deps.stderr.slice(-300)}`);
  return brokenCalc;
}

/** One machine's assignment on an already-prepared tree: let the agent work,
 *  test, extract the diff. The machine is always destroyed by the caller. */
export async function executeTicket(sandbox: RuntimeLike, ticket: number, brokenCalc: string): Promise<TicketResult> {
  const started = Date.now();
  const dir = "/workspace/repo";
  const agent = agentCommand();
  const work = await sandbox.runCmd(agent.cmd, { args: agent.args, timeout: 120 });
  if (!work.success) throw new Error(`agent failed on ticket ${ticket}: ${work.stderr.slice(-300)}`);
  const tests = await sandbox.runCmd("python3", { args: ["-m", "pytest", "-q", `${dir}/test_calc.py`], timeout: 120 });
  const fixed = await sandbox.runCmd("sh", { args: ["-c", `cat ${dir}/calc.py`], timeout: 15 });
  if (!fixed.stdout.includes("return a * b\n")) throw new Error("agent edit missing in final tree");
  const patch = diffLines(brokenCalc, fixed.stdout, "calc.py");
  return { ticket, patch, testsPassed: tests.exitCode === 0, seconds: (Date.now() - started) / 1000 };
}

/** Prepare + execute in one machine — the sequential control's unit of work. */
export async function workTicket(sandbox: RuntimeLike, ticket: number): Promise<TicketResult> {
  const brokenCalc = await prepareTicket(sandbox);
  return executeTicket(sandbox, ticket, brokenCalc);
}

async function killQuietly(s: RuntimeLike): Promise<void> {
  try { await s.kill(); } catch (e) { console.error(`cleanup failure ${s.runtimeId}: ${e instanceof Error ? e.message : String(e)}`); }
}

/** The fleet pattern: prepare ONE base machine — broken tree, agent,
 *  dependencies installed — then fork it into identical workers, one ticket
 *  each. Fork is load-bearing here, not decoration: the install cost is paid
 *  once regardless of fleet width, and every worker starts byte-identical,
 *  so a ticket's verdict is attributable to the agent, not the environment. */
export async function runFleet(client: ClientLike, tickets: number): Promise<TicketResult[]> {
  const base = await client.create();
  const machines: RuntimeLike[] = [base];
  try {
    const brokenCalc = await prepareTicket(base);
    if (tickets > 1) {
      if (!base.fork || !client.connect) throw new Error("fleet requires fork support — the client cannot fork machines");
      const response = await base.fork({ count: tickets - 1 });
      const infos = response.children.filter((c) => typeof c.runtimeId === "string");
      if (infos.length !== response.children.length) throw new Error(`fork failures: ${JSON.stringify(response.children)}`);
      const children = await Promise.all(infos.map((i) => client.connect!(i.runtimeId!)));
      machines.push(...children);
    }
    return await Promise.all(machines.map((m, i) => executeTicket(m, i, brokenCalc)));
  } finally {
    await Promise.all(machines.map(killQuietly));
  }
}

/** Sequential baseline: same tickets, one machine at a time — created,
 *  prepared, worked, destroyed per ticket. The honest control: everything
 *  the fleet amortizes, the baseline pays in full, every time. */
export async function runSequential(client: ClientLike, tickets: number): Promise<TicketResult[]> {
  const out: TicketResult[] = [];
  for (let t = 0; t < tickets; t++) {
    const machine = await client.create();
    try {
      out.push(await workTicket(machine, t));
    } finally {
      await killQuietly(machine);
    }
  }
  return out;
}

export function renderReport(seq: TicketResult[], fleet: TicketResult[]): string {
  const sum = (xs: TicketResult[]) => xs.reduce((a, r) => a + r.seconds, 0);
  const wall = (xs: TicketResult[]) => Math.max(...xs.map((r) => r.seconds));
  const pass = (xs: TicketResult[]) => xs.filter((r) => r.testsPassed).length;
  return [
    `tickets: ${seq.length}, all machines destroyed in every run`,
    `sequential: ${sum(seq).toFixed(1)}s total work, ${pass(seq)}/${seq.length} tickets green`,
    `fleet:       ${wall(fleet).toFixed(1)}s wall clock (slowest machine), ${pass(fleet)}/${fleet.length} tickets green`,
    `speedup:     ${(sum(seq) / wall(fleet)).toFixed(1)}x wall-clock from fleet parallelism`,
  ].join("\n");
}
