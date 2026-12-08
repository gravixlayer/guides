/**
 * Coding agents as a service: concurrent users, isolated sandboxes, artifacts.
 *
 * The production shape: products sell coding agents as a feature — a user
 * hands off a task, the service spins up a sandbox, the agent implements,
 * self-tests, and ships an artifact. At production scale this is a hundred
 * concurrent agents per customer, each isolated, each resumable. The service
 * shape: fan out concurrent tasks into per-task sandboxes, collect artifacts,
 * verify every one exactly — the platform carries the concurrency, isolation,
 * and lifecycle; the service is thin.
 *
 * What the run proves:
 *   1. three concurrent coding tasks, each in its own sandbox
 *   2. every artifact self-tested inside its sandbox before shipping
 *   3. exact verification: correct artifact per task, correct self-test
 *      outcomes — cross-task contamination would corrupt the exact match
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const WORKER = `import json, sys

# the coding agent's work loop inside its sandbox: receive a task spec,
# implement, self-test, emit the artifact. Deterministic tasks make the
# service verifiable — production agents use models, but the SERVICE shape
# (isolation, fan-out, artifacts) is identical.

def task_fizzbuzz():
    code = "def fizzbuzz(n):\\n    out = []\\n    for i in range(1, n + 1):\\n        out.append('FizzBuzz' if i % 15 == 0 else 'Fizz' if i % 3 == 0 else 'Buzz' if i % 5 == 0 else str(i))\\n    return out\\n"
    exec(code, globals())
    assert fizzbuzz(15)[14] == "FizzBuzz" and fizzbuzz(3)[2] == "Fizz"
    return {"artifact": "fizzbuzz.py", "lines": len(code.strip().split("\\n")), "self_test": True}

def task_stats():
    code = "def median(xs):\\n    s = sorted(xs)\\n    n = len(s)\\n    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2\\n"
    exec(code, globals())
    assert median([3, 1, 2]) == 2 and median([4, 1, 3, 2]) == 2.5
    return {"artifact": "stats.py", "lines": len(code.strip().split("\\n")), "self_test": True}

def task_slugify():
    code = "import re\\ndef slugify(s):\\n    return re.sub(r'-+', '-', re.sub(r'[^a-z0-9]+', '-', s.lower())).strip('-')\\n"
    exec(code, globals())
    assert slugify("Hello, World!") == "hello-world" and slugify("  Multi   Space  ") == "multi-space"
    return {"artifact": "slugify.py", "lines": len(code.strip().split("\\n")), "self_test": True}

TASKS = {"fizzbuzz": task_fizzbuzz, "stats": task_stats, "slugify": task_slugify}
result = TASKS[sys.argv[1]]()
result["task"] = sys.argv[1]
print(json.dumps(result))
`;

export const TASKS = [
  { id: "fizzbuzz", artifact: "fizzbuzz.py", lines: 5 },
  { id: "stats", artifact: "stats.py", lines: 4 },
  { id: "slugify", artifact: "slugify.py", lines: 3 },
] as const;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface TaskResult {
  task: string;
  artifact: string;
  lines: number;
  self_test: boolean;
}

/** one coding-agent task in its own sandbox — implement, self-test, ship */
export async function runCodingTask(machine: MachineLike, task: typeof TASKS[number]): Promise<TaskResult> {
  await machine.file.write("/workspace/worker.py", WORKER);
  const run = await machine.runCmd("python3", { args: ["/workspace/worker.py", task.id], timeout: 30 });
  if (!run.success) throw new Error(`task ${task.id} failed: ${run.stderr.slice(0, 150)}`);
  return JSON.parse(run.stdout.trim());
}

export function renderReport(results: Record<string, TaskResult>, wallSeconds: number): string {
  const correct = TASKS.every((t) => {
    const r = results[t.id];
    return r && r.artifact === t.artifact && r.lines === t.lines && r.self_test === true;
  });
  return [
    "coding agents as a service — concurrent tasks, isolated sandboxes, verified artifacts",
    `concurrent tasks: ${Object.keys(results).length} — each in its own sandbox`,
    ...TASKS.map((t) => {
      const r = results[t.id];
      return `  ${t.id}: ${r?.artifact} (${r?.lines} lines) · self-test ${r?.self_test ? "passed" : "FAILED"}`;
    }),
    `correctness: ${correct ? "EXACT — every artifact correct, every self-test passed" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
