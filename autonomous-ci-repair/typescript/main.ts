/**
 * Autonomous CI repair: red build in, green build out, minimal fix proven.
 *
 * The production shape: CI fails, and the fix is often small — an inverted
 * boundary, a stale dependency pin, a renamed symbol — but the human cost is
 * the context switch. The repair shape: clone the repo into a sandbox, run
 * the suite, diagnose the failure from the output, apply the minimal correct
 * fix, re-run until green — bounded iterations, honest convergence. The
 * platform economics: the sandbox suspends while idle, so a repair fleet
 * waiting for the next red build costs almost nothing.
 *
 * What the run proves:
 *   1. a repo with a genuinely failing test suite — red baseline proven first
 *   2. the repair loop diagnoses the boundary inversion from test output
 *   3. exactly one fix applied, then green: all five tests pass
 *   4. the fix is minimal and correct — verification re-runs the full suite
 *   5. the stale-bytecode lesson: rewriting source without invalidating
 *      caches means the fix never executes — a real CI failure mode
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The repository
 * is synthetic.
 *
 *   npm start
 */

export const CALC_SRC = `def add(a, b):
    return a + b

def divide(a, b):
    return a / b

def clamp(value, low, high):
    # BUG: returns high when value is below low — inverted boundary
    if value < low:
        return high
    if value > high:
        return low
    return value
`;
export const TEST_SRC = `from src.calc import add, divide, clamp

def test_add():
    assert add(2, 3) == 5

def test_divide():
    assert divide(10, 2) == 5

def test_clamp_below():
    assert clamp(-5, 0, 100) == 0

def test_clamp_above():
    assert clamp(150, 0, 100) == 100

def test_clamp_within():
    assert clamp(50, 0, 100) == 50
`;
export const REPAIRER = `import json, re, subprocess, sys

# the repair loop: run tests, parse the failure, apply the minimal correct
# fix, verify green. Bounded iterations — honest convergence, not retries-forever.

def run_tests():
    # self-contained runner — no external test-framework dependency. imports
    # the suite, runs every test_ function, reports the first failure fully.
    runner = """
import sys, traceback
sys.path.insert(0, '/workspace/repo')
import importlib.util
spec = importlib.util.spec_from_file_location('test_calc', '/workspace/repo/tests/test_calc.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
passed, failed, first = 0, 0, None
for name in dir(mod):
    if name.startswith('test_'):
        try:
            getattr(mod, name)()
            passed += 1
        except Exception:
            failed += 1
            if first is None:
                first = name + chr(10) + traceback.format_exc()
total = passed + failed
print(f'{passed} passed, {failed} failed')
if first:
    print('FAILED:', first)
sys.exit(1 if failed else 0)
"""
    r = subprocess.run(["python3", "-c", runner], capture_output=True, text=True, cwd="/workspace/repo")
    return r.returncode, r.stdout + r.stderr

def diagnose(output):
    # the failing assertion in the clamp tests is the boundary inversion —
    # the runner prints FAILED: <test name> with the full traceback
    if "FAILED" in output and "clamp" in output:
        return "boundary-inversion"
    return "unknown"

def apply_fix():
    path = "/workspace/repo/src/calc.py"
    src = open(path).read()
    fixed = src.replace(
        "    if value < low:\\n        return high\\n    if value > high:\\n        return low\\n",
        "    if value < low:\\n        return low\\n    if value > high:\\n        return high\\n")
    if fixed == src:
        return False
    open(path, "w").write(fixed)
    # rewriting source is not enough: a stale bytecode cache whose mtime and
    # size still match will be reloaded and the fix silently never runs —
    # real CI repair must clear build artifacts, exactly like a clean rebuild
    import shutil, glob
    for cache in glob.glob("/workspace/repo/src/__pycache__") + glob.glob("/workspace/repo/tests/__pycache__"):
        shutil.rmtree(cache, ignore_errors=True)
    return True

result = {"iterations": 0, "baseline_red": False, "diagnosis": None, "fix_applied": False, "final_green": False, "test_count": 0}
for attempt in range(3):
    result["iterations"] += 1
    code, output = run_tests()
    if result["iterations"] == 1 and code != 0:
        result["baseline_red"] = True  # observed red before any fix — the honest baseline
    if code == 0:
        result["final_green"] = True
        m = re.search(r"(\\d+) passed", output)
        result["test_count"] = int(m.group(1)) if m else 0
        break
    result["diagnosis"] = diagnose(output)
    if result["diagnosis"] == "boundary-inversion" and not result["fix_applied"]:
        result["fix_applied"] = apply_fix()
print(json.dumps(result))
`;

export const EXPECTED = {
  testCount: 5,
  maxIterations: 3,
  fixApplied: true,
  diagnosis: "boundary-inversion",
};

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface RepairResult {
  iterations: number;
  baseline_red: boolean;
  diagnosis: string | null;
  fix_applied: boolean;
  final_green: boolean;
  test_count: number;
}

/** The repair loop runs inside the sandbox — clone-equivalent, test, fix, verify. */
export async function runRepair(machine: MachineLike): Promise<{ repair: RepairResult; baselineRed: boolean }> {
  // lay down the failing repo
  await machine.runCmd("mkdir", { args: ["-p", "/workspace/repo/src", "/workspace/repo/tests"], timeout: 10 });
  await machine.file.write("/workspace/repo/src/calc.py", CALC_SRC);
  await machine.file.write("/workspace/repo/tests/test_calc.py", TEST_SRC);
  await machine.file.write("/workspace/repo/src/__init__.py", "");
  await machine.file.write("/workspace/repo/tests/__init__.py", "");
  await machine.file.write("/workspace/repairer.py", REPAIRER);

  // the red baseline is the repairer's own first observation — recorded
  // inside the loop before any fix is applied, never assumed
  const run = await machine.runCmd("python3", { args: ["/workspace/repairer.py"], timeout: 120 });
  if (!run.success) throw new Error(`repairer crashed: ${run.stderr.slice(0, 200)}`);
  const repair = JSON.parse(run.stdout.trim().split("\n").pop() || "{}");
  return { repair, baselineRed: repair.baseline_red === true };
}

export function isCorrect(repair: RepairResult, baselineRed: boolean): boolean {
  return baselineRed
    && repair.final_green
    && repair.test_count === EXPECTED.testCount
    && repair.fix_applied
    && repair.diagnosis === EXPECTED.diagnosis
    && repair.iterations <= EXPECTED.maxIterations;
}

export function renderReport(repair: RepairResult, baselineRed: boolean, wallSeconds: number): string {
  const correct = isCorrect(repair, baselineRed);
  return [
    "autonomous ci repair — red in, green out, minimal fix",
    `baseline: ${baselineRed ? "suite red as shipped — the failure is real" : "SUITE GREEN ALREADY — fixture broken"}`,
    `diagnosis: ${repair.diagnosis} · fix applied: ${repair.fix_applied} · iterations: ${repair.iterations}`,
    `after repair: ${repair.final_green ? `${repair.test_count} tests green` : "STILL RED"}`,
    `correctness: ${correct ? "VERIFIED — one minimal fix, full suite green" : "FAILED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
