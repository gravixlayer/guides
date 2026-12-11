import json, re, subprocess, sys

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
        "    if value < low:\n        return high\n    if value > high:\n        return low\n",
        "    if value < low:\n        return low\n    if value > high:\n        return high\n")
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
        m = re.search(r"(\d+) passed", output)
        result["test_count"] = int(m.group(1)) if m else 0
        break
    result["diagnosis"] = diagnose(output)
    if result["diagnosis"] == "boundary-inversion" and not result["fix_applied"]:
        result["fix_applied"] = apply_fix()
print(json.dumps(result))
