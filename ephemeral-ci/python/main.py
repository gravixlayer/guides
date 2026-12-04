#!/usr/bin/env python3
"""
Run a test suite inside a fresh, single-use microVM — ephemeral CI.

One-key contract: GRAVIXLAYER_API_KEY is the only secret. The machine is
created for this run and destroyed in a finally — untrusted code never
executes outside it, and nothing persists after it.

    python3 main.py --demo                                  self-contained demo
    python3 main.py --repo URL --ref SHA                    test a real revision
    python3 main.py --repo URL --ref SHA --cmd "npm test"

The process exit code is the test suite's exit code — wire it into CI.
"""
import json
import os
import re
import sys
import time

TEMPLATE = "base-small"
WORKDIR = "/workspace/app"
SETUP_TIMEOUT_S = 180
TEST_TIMEOUT_S = 600

DEMO_PROJECT = {
    "calc.py": "def add(a, b):\n    return a + b\n\ndef div(a, b):\n    return a / b\n",
    "test_calc.py": "from calc import add, div\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_div():\n    assert div(10, 2) == 5\n",
    "requirements.txt": "pytest==8.3.4\n",
}


def parse_args(argv):
    def get(k):
        return argv[argv.index(k) + 1] if k in argv else None

    return {
        "demo": "--demo" in argv or "--ci" in argv,
        "repo": get("--repo"),
        "ref": get("--ref"),
        "cmd": get("--cmd") or "python -m pytest -q",
    }


def validate_repo(repo):
    """Clone URLs: https or ssh-style git remotes, never an option-like string."""
    if not re.match(r"^(https://|git@)[A-Za-z0-9._~:/@-]+$", repo):
        raise ValueError(f"invalid --repo: {json.dumps(repo)}")
    return repo


def validate_ref(ref):
    """Revisions: a commit SHA or a git ref name; never an option-like string."""
    if ref.startswith("-") or not re.match(r"^[A-Za-z0-9._/-]{1,255}$", ref) or ".." in ref:
        raise ValueError(f"invalid --ref: {json.dumps(ref)}")
    return ref


def checked(sandbox, step, cmd, args, working_dir=None, timeout=None):
    r = sandbox.run_cmd(cmd, args=args, working_dir=working_dir, timeout=timeout)
    if not r.success:
        raise RuntimeError(f"{step} failed (exit {r.exit_code}): {r.stderr[-1500:]}")
    return r


def prepare(sandbox, a):
    if a["demo"]:
        for name, content in DEMO_PROJECT.items():
            sandbox.file.write(f"{WORKDIR}/{name}", content)
        checked(sandbox, "dependency install", "python3", ["-m", "pip", "install", "-q", "-r", "requirements.txt"], working_dir=WORKDIR, timeout=SETUP_TIMEOUT_S)
        return
    checked(sandbox, "clone", "git", ["clone", "--quiet", "--", a["repo"], WORKDIR], timeout=SETUP_TIMEOUT_S)
    checked(sandbox, "checkout", "git", ["checkout", "--quiet", a["ref"]], working_dir=WORKDIR)


def run(sandbox, a):
    """The whole lifecycle given a machine: prepare, run the suite, destroy the
    machine even when the suite crashes. Tests drive it with a scripted fake."""
    started = time.monotonic()
    try:
        prepare(sandbox, a)
        print(f"running tests: {a['cmd']}")
        # The test command is the pipeline author's own configuration — it runs
        # through a shell on purpose, inside the single-use machine.
        proc = sandbox.run_cmd("sh", args=["-c", a["cmd"]], working_dir=WORKDIR, timeout=TEST_TIMEOUT_S)
        sys.stdout.write(proc.stdout[-4000:])
        if proc.stderr:
            sys.stderr.write(proc.stderr[-1500:])
        print(f"elapsed: {time.monotonic() - started:.1f}s, test exit: {proc.exit_code}")
        return proc.exit_code
    finally:
        sandbox.kill()
        print(f"runtime {sandbox.runtime_id}: destroyed")


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    a = parse_args(sys.argv[1:])
    if not a["demo"]:
        if not (a["repo"] and a["ref"]):
            raise RuntimeError("either --demo or both --repo and --ref are required")
        # Validate before any machine exists — rejected input never costs a runtime.
        validate_repo(a["repo"])
        validate_ref(a["ref"])
    from gravixlayer import GravixLayer

    sandbox = GravixLayer().runtime.create(template=TEMPLATE)
    print(f"runtime {sandbox.runtime_id}: created ({TEMPLATE})")
    return run(sandbox, a)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
