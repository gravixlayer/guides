#!/usr/bin/env python3
"""
Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.

One-key contract: GRAVIXLAYER_API_KEY is the only infrastructure secret.
The harness provisions everything else itself, idempotently:

  1. clones upstream OSWorld into ./_upstream if absent
  2. installs the Gravix provider (our original code, ../provider/)
  3. installs the benchmark's Python dependencies (once, marker-cached)
  4. builds the `osworld` template if your project does not have it
  5. writes a task-selection meta file and invokes the benchmark's own
     run.py — scores come from the benchmark's own evaluator
  6. collects scores, per-task recordings, and trajectories into ../results/

The model under test is a parameter of the benchmark, not of the
infrastructure: OSWorld's agents read OPENAI_API_KEY / ANTHROPIC_API_KEY.

Usage:
    export GRAVIXLAYER_API_KEY=...
    python main.py                          # 3-task smoke subset
    python main.py --tasks 10 --model gpt-4o
    python main.py --domain chrome
    python main.py --clean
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
OSWORLD_REPO = "https://github.com/xlang-ai/OSWorld.git"


class HarnessError(RuntimeError):
    """A provisioning or execution step failed; message is user-actionable."""


def sh(cmd: list[str], cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess:
    print(f"+ {' '.join(cmd)}", flush=True)
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise HarnessError(f"command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr[-2000:]}")
    return proc


def require_key() -> None:
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise HarnessError("GRAVIXLAYER_API_KEY is not set — the one required secret.")


def clone_upstream() -> None:
    if (UPSTREAM / "desktop_env").is_dir():
        print("upstream OSWorld: present, reusing")
        return
    sh(["git", "clone", "--depth", "1", OSWORLD_REPO, str(UPSTREAM)])
    proc = sh(["git", "rev-parse", "HEAD"], cwd=UPSTREAM)
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "upstream_commit.txt").write_text(proc.stdout.strip() + "\n")


def install_provider() -> None:
    dest = UPSTREAM / "desktop_env" / "providers" / "gravix"
    dest.mkdir(parents=True, exist_ok=True)
    for f in PROVIDER_SRC.iterdir():
        if f.suffix == ".py" or f.name == "osworld.Dockerfile":
            shutil.copy2(f, dest / f.name)
    init = UPSTREAM / "desktop_env" / "providers" / "__init__.py"
    if init.exists() and "gravix" not in init.read_text():
        with init.open("a") as fh:
            fh.write("\nfrom desktop_env.providers.gravix.provider import GravixProvider\n")
    print("provider installed into upstream tree")


def ensure_python_deps() -> None:
    marker = UPSTREAM / ".deps_installed"
    if marker.exists():
        return
    sh([sys.executable, "-m", "pip", "install", "-q", "-r", "requirements.txt"], cwd=UPSTREAM)
    sh([sys.executable, "-m", "pip", "install", "-q", "gravixlayer"])
    marker.write_text("ok\n")
    print("python dependencies installed")


def ensure_template() -> None:
    from gravixlayer import GravixLayer
    client = GravixLayer()
    name = os.environ.get("GRAVIX_OSWORLD_TEMPLATE", "osworld")
    try:
        existing = client.templates.list()
        items = getattr(existing, "templates", existing) or []
        if any(getattr(t, "name", "") == name for t in items):
            print(f"template {name!r}: exists, reusing")
            return
    except Exception as e:  # listing must never block a build attempt
        print(f"template list inconclusive ({e}); attempting build")
    print(f"template {name!r}: building — the one slow step, reused permanently after")
    sh([sys.executable, "-m", "desktop_env.providers.gravix.build_template", "--name", name], cwd=UPSTREAM)


def write_selection(limit: int, domain: str | None) -> dict[str, list[str]]:
    """The benchmark selects tasks through a meta file {domain: [task_id]} —
    write our subset in exactly that format; no invented flags."""
    test_all = json.loads((UPSTREAM / "evaluation_examples" / "test_all.json").read_text())
    sel: dict[str, list[str]] = {}
    remaining = limit
    for dom in sorted(test_all):
        if domain and dom != domain:
            continue
        take = sorted(test_all[dom])[:remaining]
        if take:
            sel[dom] = take
        remaining -= len(take)
        if remaining <= 0:
            break
    (UPSTREAM / "evaluation_examples" / "gravix_subset.json").write_text(json.dumps(sel, indent=2) + "\n")
    return sel


def run_evaluation(selection: dict[str, list[str]], model: str) -> None:
    """Upstream run.py iterates a domain's tasks internally; the evaluator writes
    result.txt, traj.jsonl, and recording.mp4 per task under
    result_dir/action_space/observation_type/model/domain/task_id/."""
    env = dict(os.environ)
    env.setdefault("GRAVIX_OSWORLD_TEMPLATE", "osworld")
    for dom, tasks in selection.items():
        print(f"running domain {dom} ({len(tasks)} tasks)")
        sh([
            sys.executable, "run.py",
            "--provider_name", "gravix",
            "--headless", "True",
            "--test_all_meta_path", "evaluation_examples/gravix_subset.json",
            "--domain", dom,
            "--model", model,
            "--result_dir", str(RESULTS / "osworld-runs"),
        ], cwd=UPSTREAM, env=env, check=False)


def collect_results() -> dict:
    root = RESULTS / "osworld-runs"
    scores: dict[str, float] = {}
    videos = 0
    vdir = RESULTS / "videos"
    vdir.mkdir(exist_ok=True)
    for result_file in sorted(root.rglob("result.txt")) if root.is_dir() else []:
        task_dir = result_file.parent
        key = f"{task_dir.parent.name}/{task_dir.name}"
        try:
            scores[key] = float(result_file.read_text().strip())
        except ValueError:
            scores[key] = -1.0
        mp4 = task_dir / "recording.mp4"
        if mp4.exists():
            shutil.copy2(mp4, vdir / f"{task_dir.parent.name}--{task_dir.name}.mp4")
            videos += 1
        traj = task_dir / "traj.jsonl"
        if traj.exists():
            shutil.copy2(traj, vdir / f"{task_dir.parent.name}--{task_dir.name}.traj.jsonl")
    scored = [s for s in scores.values() if s >= 0]
    summary = {
        "tasks_attempted": len(scores),
        "tasks_scored": len(scored),
        "mean_score": round(sum(scored) / len(scored), 4) if scored else None,
        "videos_collected": videos,
        "ran_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "scores": scores,
    }
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"summary: tasks_scored={summary['tasks_scored']} mean={summary['mean_score']} videos={videos}")
    return summary


def clean() -> None:
    shutil.rmtree(UPSTREAM, ignore_errors=True)
    print("upstream clone removed; templates are server-side and left intact")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tasks", type=int, default=3, help="number of tasks to run (default 3)")
    ap.add_argument("--domain", type=str, default=None, help="restrict to one OSWorld domain")
    ap.add_argument("--model", type=str, default="gpt-4o", help="model under test")
    ap.add_argument("--ci", action="store_true", help="CI mode: minimal subset")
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
        ensure_python_deps()
        ensure_template()
        selection = write_selection(1 if args.ci else args.tasks, args.domain)
        if not selection:
            raise HarnessError("no tasks selected — check --domain")
        run_evaluation(selection, args.model)
        collect_results()
        return 0
    except HarnessError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
