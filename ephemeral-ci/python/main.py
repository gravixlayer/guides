#!/usr/bin/env python3
"""
Run a test suite inside a fresh, single-use microVM — ephemeral CI.

One-key contract: GRAVIXLAYER_API_KEY is the only secret. The machine is
created for this run and destroyed in all paths, including failure —
untrusted code never executes outside it, and nothing persists after it.

Modes:
    python main.py --demo                     # self-contained: generates a tiny
                                              # project with a test suite and runs it
    python main.py --repo URL --ref SHA       # clone and test a real revision
    python main.py --repo URL --ref SHA --cmd "npm test"

Exit code is the test suite's exit code — wire it straight into CI.
"""
from __future__ import annotations

import argparse
import sys
import time

from gravixlayer import GravixLayer

TEMPLATE = "base-small"

DEMO_PROJECT = {
    "app/calc.py": 'def add(a, b):\n    return a + b\n\ndef div(a, b):\n    return a / b\n',
    "app/test_calc.py": (
        "from calc import add, div\n\n"
        "def test_add():\n    assert add(2, 3) == 5\n\n"
        "def test_div():\n    assert div(10, 2) == 5\n"
    ),
    "app/requirements.txt": "pytest==8.3.4\n",
}


def run_in_sandbox(repo: str | None, ref: str | None, cmd: str, demo: bool) -> int:
    client = GravixLayer()
    sandbox = client.runtime.create(template=TEMPLATE)
    rid = sandbox.runtime_id
    started = time.time()
    print(f"runtime {rid}: created, template {TEMPLATE}")
    try:
        if demo:
            for path, content in DEMO_PROJECT.items():
                sandbox.files.write(path, content)
            checkout = "cd app && pip install -q -r requirements.txt"
        else:
            assert repo and ref
            sandbox.run_cmd(command="git", args=["clone", "--quiet", repo, "app"])
            checkout = f"cd app && git checkout -q {ref}"
        proc = sandbox.run_cmd(command="bash", args=["-lc", checkout], timeout_ms=180_000)
        if proc.exit_code != 0:
            print(f"checkout/setup failed:\n{proc.stderr[-1500:]}")
            return proc.exit_code
        print(f"running tests: {cmd}")
        proc = sandbox.run_cmd(command="bash", args=["-lc", f"cd app && {cmd}"], timeout_ms=600_000)
        sys.stdout.write(proc.stdout[-4000:])
        if proc.stderr:
            sys.stderr.write(proc.stderr[-1500:])
        print(f"elapsed: {time.time() - started:.1f}s, test exit: {proc.exit_code}")
        return proc.exit_code
    finally:
        # The machine is single-use by construction — destroyed on every path.
        sandbox.kill()
        print(f"runtime {rid}: destroyed")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--demo", action="store_true")
    ap.add_argument("--repo", type=str, default=None)
    ap.add_argument("--ref", type=str, default=None)
    ap.add_argument("--cmd", type=str, default="python -m pytest -q")
    ap.add_argument("--ci", action="store_true", help="CI mode: demo only, strict exit")
    args = ap.parse_args()
    if not args.demo and not (args.repo and args.ref):
        ap.error("either --demo or both --repo and --ref are required")
    return run_in_sandbox(args.repo, args.ref, args.cmd, args.demo or args.ci)


if __name__ == "__main__":
    sys.exit(main())
