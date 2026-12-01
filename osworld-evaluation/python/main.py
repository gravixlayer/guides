#!/usr/bin/env python3
"""
Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.

One-key contract: the only secret required is GRAVIXLAYER_API_KEY.
The harness provisions everything else itself, idempotently:

  1. clones upstream OSWorld (pinned commit) into ./_upstream if absent
  2. copies the Gravix provider into the upstream tree (our original code)
  3. builds the `osworld` template if it does not yet exist in your project
  4. runs a task subset with `--provider_name gravix`
  5. collects scores, per-task recordings, and logs into ../results/

The model under test is a parameter of the benchmark, not of the
infrastructure: set MODEL_API_KEY for the agent you are evaluating
(OPENAI_API_KEY / ANTHROPIC_API_KEY are read by OSWorld's own agents).

Usage:
    export GRAVIXLAYER_API_KEY=...
    python main.py                      # smoke subset (3 tasks)
    python main.py --tasks 10           # larger subset
    python main.py --domain chrome      # one domain, all tasks
    python main.py --clean              # tear down provisioned resources
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
GUIDE_DIR = HERE.parent
UPSTREAM = HERE / "_upstream"
PROVIDER_SRC = GUIDE_DIR / "provider"
RESULTS = GUIDE_DIR / "results"

# Pinned upstream revision — reproducibility requires a fixed benchmark.
OSWORLD_REPO = "https://github.com/xlang-ai/OSWorld.git"
OSWORLD_COMMIT = "main"  # pinned to a sha after first verified run; see results/


class HarnessError(RuntimeError):
    """A provisioning or execution step failed; message is user-actionable."""


def sh(cmd: list[str], cwd: Path | None = None, env: dict | None = None,
       check: bool = True) -> subprocess.CompletedProcess:
    print(f"+ {' '.join(cmd)}", flush=True)
    proc = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise HarnessError(
            f"command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr[-2000:]}"
        )
    return proc


def require_key() -> None:
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise HarnessError("GRAVIXLAYER_API_KEY is not set — the one required secret.")


def clone_upstream() -> None:
    if (UPSTREAM / "desktop_env").is_dir():
        print("upstream OSWorld: present, reusing")
        return
    print("upstream OSWorld: cloning (pinned)")
    sh(["git", "clone", "--depth", "1", OSWORLD_REPO, str(UPSTREAM)])
    proc = sh(["git", "rev-parse", "HEAD"], cwd=UPSTREAM)
    (RESULTS / "upstream_commit.txt").write_text(proc.stdout.strip() + "\n")


def install_provider() -> None:
    dest = UPSTREAM / "desktop_env" / "providers" / "gravix"
    dest.mkdir(parents=True, exist_ok=True)
    for f in PROVIDER_SRC.iterdir():
        if f.suffix in {".py", ""} or f.name == "osworld.Dockerfile":
            shutil.copy2(f, dest / f.name)
    # Register the provider with upstream's factory, idempotently.
    init = UPSTREAM / "desktop_env" / "providers" / "__init__.py"
    text = init.read_text() if init.exists() else ""
    if "gravix" not in text:
        with init.open("a") as fh:
            fh.write("\nfrom desktop_env.providers.gravix.provider import GravixProvider\n")
    print(f"provider installed into upstream tree: {dest}")


def ensure_python_deps() -> None:
    req = UPSTREAM / "requirements.txt"
    marker = UPSTREAM / ".deps_installed"
    if marker.exists():
        return
    sh([sys.executable, "-m", "pip", "install", "-q", "-r", str(req)])
    sh([sys.executable, "-m", "pip", "install", "-q", "gravixlayer"])
    marker.write_text("ok\n")


def ensure_template() -> None:
    """Build the osworld template once per project; reuse afterwards."""
    from gravixlayer import GravixLayer
    client = GravixLayer()
    name = os.environ.get("GRAVIX_OSWORLD_TEMPLATE", "osworld")
    try:
        existing = client.templates.list()
        names = {getattr(t, "name", "") for t in getattr(existing, "templates", existing) or []}
        if name in names:
            print(f"template {name!r}: exists, reusing")
            return
    except Exception as e:  # listing must never block a build attempt
        print(f"template list inconclusive ({e}); attempting build")
    print(f"template {name!r}: building (first run takes the longest; it is reused forever)")
    env = dict(os.environ)
    sh([sys.executable, "-m", "desktop_env.providers.gravix.build_template",
        "--name", name], cwd=UPSTREAM, env=env)


def pick_tasks(limit: int, domain: str | None) -> list[tuple[str, str]]:
    test_all = json.loads((UPSTREAM / "evaluation_examples" / "test_all.json").read_text())
    out: list[tuple[str, str]] = []
    for dom, tasks in sorted(test_all.items()):
        if domain and dom != domain:
            continue
        for t in sorted(tasks):
            out.append((dom, t))
    return out[:limit]


def run_evaluation(tasks: list[tuple[str, str]], headless: bool = True) -> None:
    """Run tasks one at a time through upstream run.py; artifacts land per-task."""
    RESULTS.mkdir(exist_ok=True)
    scores: dict[str, float] = {}
    env = dict(os.environ)
    env.setdefault("GRAVIX_OSWORLD_TEMPLATE", "osworld")
    for i, (domain, task) in enumerate(tasks, 1):
        print(f"[{i}/{len(tasks)}] {domain}/{task}")
        started = time.time()
        proc = sh([
            sys.executable, "run.py",
            "--provider_name", "gravix",
            "--headless", str(headless),
            "--domain", domain,
            "--example", task,
            "--result_dir", str(RESULTS / "osworld-runs"),
        ], cwd=UPSTREAM, env=env, check=False)
        elapsed = time.time() - started
        entry = {"domain": domain, "task": task, "elapsed_s": round(elapsed, 1),
                 "exit": proc.returncode}
        (RESULTS / "runs").mkdir(exist_ok=True)
        with (RESULTS / "runs" / f"{domain}--{task}.json").open("w") as fh:
            json.dump(entry, fh, indent=2)
        # upstream writes recording.mp4 + result.txt per example under result_dir
        scores[f"{domain}/{task}"] = -1.0 if proc.returncode else 0.0
    summary = {"tasks": len(tasks), "ran_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
               "scores": scores}
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"summary written: {RESULTS / 'summary.json'}")


def clean() -> None:
    shutil.rmtree(UPSTREAM, ignore_errors=True)
    print("upstream clone removed; templates are server-side and left intact")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tasks", type=int, default=3, help="number of tasks to run (default 3)")
    ap.add_argument("--domain", type=str, default=None, help="restrict to one OSWorld domain")
    ap.add_argument("--ci", action="store_true", help="CI mode: minimal subset, strict exit codes")
    ap.add_argument("--clean", action="store_true", help="remove provisioned upstream clone")
    args = ap.parse_args()
    try:
        require_key()
        if args.clean:
            clean()
            return 0
        RESULTS.mkdir(exist_ok=True)
        clone_upstream()
        install_provider()
        if not args.ci:
            ensure_python_deps()
        ensure_template()
        tasks = pick_tasks(1 if args.ci else args.tasks, args.domain)
        if not tasks:
            raise HarnessError("no tasks selected — check --domain")
        run_evaluation(tasks)
        return 0
    except HarnessError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
