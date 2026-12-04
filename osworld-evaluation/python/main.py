#!/usr/bin/env python3
"""
Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.

GRAVIXLAYER_API_KEY is the only infrastructure secret. The model under test
is a parameter of the benchmark: evaluating a model needs that model's own
key (OPENAI_API_KEY for gpt-*, ANTHROPIC_API_KEY for claude-*, ...), which
the benchmark's agent reads. `--verify` needs no model key at all.

Everything else is provisioned here, idempotently:
  1. clones upstream OSWorld into ./_upstream (commit recorded in results/)
  2. installs the Gravix provider (../provider/, our code) and registers it
     with the benchmark's provider factory
  3. creates a Python 3.10–3.12 virtualenv with the benchmark's dependencies
  4. builds the desktop template once per content — its name is
     `osworld-<hash>` of the Dockerfile, build script and guest server
     tree, so a fixed template is never confused with a stale one
  5. runs the benchmark's own run.py over your task selection
  6. collects scores, per-task recordings and trajectories into ../results/

  python3 main.py --verify             infrastructure check, no model key
  python3 main.py                      3 tasks, gpt-4o
  python3 main.py --tasks 20 --envs 4 --model claude-sonnet-4-5
  python3 main.py --domain chrome --observation screenshot
  python3 main.py --clean
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).parent
GUIDE = HERE.parent
UPSTREAM = HERE / "_upstream"
VENV = UPSTREAM / ".venv"
PY = VENV / "bin" / "python"
RESULTS = GUIDE / "results" / "python"
RUNS = RESULTS / "osworld-runs"
OSWORLD_REPO = "https://github.com/xlang-ai/OSWorld.git"
# Explicit template name escape hatch — a centrally prebuilt template, for
# example. When unset, the name is content-addressed (see template_name).
TEMPLATE_OVERRIDE = os.environ.get("GRAVIX_OSWORLD_TEMPLATE")
REGISTRATION_SENTINEL = "# gravix-provider-registration"


def parse_options(argv):
    def get(k):
        return argv[argv.index(k) + 1] if k in argv else None

    def int_opt(k, d):
        v = get(k)
        if v is None:
            return d
        try:
            n = int(v)
        except ValueError:
            raise ValueError(f"{k} must be a positive integer, got {v!r}")
        if n < 1:
            raise ValueError(f"{k} must be a positive integer, got {v!r}")
        return n

    observation = get("--observation") or "screenshot"
    if observation not in ("screenshot", "a11y_tree", "screenshot_a11y_tree", "som"):
        raise ValueError("--observation must be screenshot | a11y_tree | screenshot_a11y_tree | som")
    return {
        "verify": "--verify" in argv,
        "clean": "--clean" in argv,
        "tasks": 1 if "--ci" in argv else int_opt("--tasks", 3),
        "domain": get("--domain"),
        "model": get("--model") or "gpt-4o",
        "observation": observation,
        "envs": int_opt("--envs", 1),
        "max_steps": int_opt("--max-steps", 15),
    }


def model_key_env(model):
    """The environment variable the benchmark's agent reads for a model family."""
    if re.match(r"^(gpt|o\d|chatgpt|computer-use)", model, re.I):
        return "OPENAI_API_KEY"
    if re.match(r"^claude", model, re.I):
        return "ANTHROPIC_API_KEY"
    if re.match(r"^gemini", model, re.I):
        return "GOOGLE_API_KEY"
    if re.match(r"^qwen", model, re.I):
        return "DASHSCOPE_API_KEY"
    return None


def parse_python_version(out):
    """Parse `Python 3.12.7` → (3, 12); anything else → None."""
    m = re.search(r"Python (\d+)\.(\d+)", out)
    return (int(m.group(1)), int(m.group(2))) if m else None


def supported_python(v):
    return v[0] == 3 and 10 <= v[1] <= 12


def select_tasks(all_tasks, limit, domain=None):
    """Deterministic, sorted task selection in the benchmark's meta-file shape."""
    sel = {}
    remaining = limit
    for dom in sorted(all_tasks):
        if domain and dom != domain:
            continue
        take = sorted(all_tasks[dom])[:remaining]
        if take:
            sel[dom] = take
        remaining -= len(take)
        if remaining <= 0:
            break
    return sel


def shard(selection, lanes):
    """Round-robin a selection into at most `lanes` independent meta files."""
    flat = [(dom, tid) for dom, ids in selection.items() for tid in ids]
    n = max(1, min(lanes, len(flat)))
    shards = [{} for _ in range(n)]
    for i, (dom, tid) in enumerate(flat):
        shards[i % n].setdefault(dom, []).append(tid)
    return shards


def run(cmd, args, cwd=None):
    """Run a step with its output streamed — long steps show progress."""
    print(f"+ {cmd} {' '.join(str(a) for a in args)}", flush=True)
    subprocess.run([cmd] + [str(a) for a in args], cwd=cwd, check=True)


def capture(cmd, args, cwd=None):
    return subprocess.run([cmd] + [str(a) for a in args], cwd=cwd, check=True,
                          capture_output=True, text=True).stdout.strip()


def clone_upstream():
    if (UPSTREAM / "desktop_env").exists():
        print("upstream OSWorld: present, reusing")
        return
    run("git", ["clone", "--quiet", "--depth", "1", OSWORLD_REPO, str(UPSTREAM)])


def mark_clean_state_provider(src):
    """A Gravix revert restores a fresh runtime, so `gravix` belongs in the
    clean-state provider allowlist — throws if the layout moved."""
    if re.search(r'provider_name in \{[^}]*"gravix"', src):
        return src
    patched = re.sub(r'(self\.provider_name in \{)("docker")', r'\1"gravix", \2', src)
    if patched == src:
        raise RuntimeError("upstream DesktopEnv no longer has the clean-state provider set this harness extends — pin an older OSWorld commit")
    return patched


def hash_tree(directory, h, rel=""):
    """Hash a directory tree deterministically: sorted entries, relative path
    then content, so the digest depends on exactly what the build copies in."""
    for entry in sorted(Path(directory).iterdir(), key=lambda e: e.name):
        r = f"{rel}/{entry.name}" if rel else entry.name
        if entry.is_dir():
            hash_tree(entry, h, r)
        elif entry.is_file():
            h.update(r.encode())
            h.update(entry.read_bytes())


def template_name(provider_dir, server_dir):
    """The template is content-addressed: its name derives from everything the
    build bakes in. Any change produces a new template name, so a stale
    template is never silently reused."""
    h = hashlib.sha256()
    for f in ("osworld.Dockerfile", "build_template.py"):
        h.update((Path(provider_dir) / f).read_bytes())
    hash_tree(server_dir, h)
    return f"osworld-{h.hexdigest()[:8]}"


def install_provider(upstream=UPSTREAM, guide=GUIDE):
    """Copy the provider in and wrap the benchmark's factory so `gravix`
    resolves — appended once, independent of upstream's factory layout."""
    shutil.copytree(guide / "provider", upstream / "desktop_env" / "providers" / "gravix", dirs_exist_ok=True)
    shutil.copyfile(guide / "verify" / "verify_tasks.py", upstream / "gravix_verify_tasks.py")
    env_py = upstream / "desktop_env" / "desktop_env.py"
    env_py.write_text(mark_clean_state_provider(env_py.read_text()))
    init = upstream / "desktop_env" / "providers" / "__init__.py"
    src = init.read_text()
    if REGISTRATION_SENTINEL in src or re.search(r'provider_name\s*==\s*["\']gravix["\']', src):
        return
    with open(init, "a") as f:
        f.write(f"""
{REGISTRATION_SENTINEL}
_upstream_create_vm_manager_and_provider = create_vm_manager_and_provider


def create_vm_manager_and_provider(provider_name: str, region: str, use_proxy: bool = False):
    if provider_name.lower().strip() == "gravix":
        from desktop_env.providers.gravix.manager import GravixVMManager
        from desktop_env.providers.gravix.provider import GravixProvider
        return GravixVMManager(), GravixProvider(region)
    return _upstream_create_vm_manager_and_provider(provider_name, region, use_proxy)
""")
    print("provider installed and registered")


def find_python():
    for bin in ("python3.12", "python3.11", "python3.10", "python3"):
        try:
            v = parse_python_version(capture(bin, ["--version"]))
            if v and supported_python(v):
                return bin
        except Exception:
            pass  # not installed — try the next candidate
    return None


def has_uv():
    try:
        subprocess.run(["uv", "--version"], capture_output=True, check=True)
        return True
    except Exception:
        return False


def ensure_python_env():
    """A dedicated virtualenv: the benchmark pins torch and friends to versions
    that need Python 3.10–3.12, and modern distros forbid system-wide pip."""
    marker = VENV / ".gravix-deps-installed"
    if marker.exists():
        print("python environment: present, reusing")
        return
    if not PY.exists():
        base = find_python()
        if base:
            run(base, ["-m", "venv", str(VENV)])
        elif has_uv():
            run("uv", ["venv", "--seed", "--python", "3.12", str(VENV)])
        else:
            raise RuntimeError("need Python 3.10–3.12 on PATH, or uv (https://docs.astral.sh/uv/) to provision it")
    run(str(PY), ["-m", "pip", "install", "--quiet", "--upgrade", "pip"])
    run(str(PY), ["-m", "pip", "install", "--quiet", "-r", "requirements.txt", "gravixlayer"], cwd=UPSTREAM)
    marker.write_text("ok\n")
    print("python environment: ready")


def ensure_template(template):
    import gravixlayer

    client = gravixlayer.GravixLayer()
    templates = client.templates.list()
    entries = templates.get("templates", templates) if isinstance(templates, dict) else templates
    names = [t.get("name") if isinstance(t, dict) else getattr(t, "name", "") for t in entries]
    if template in names:
        print(f"template {template}: exists, reusing")
        return
    print(f"template {template}: building — the one slow step, reused until the content changes")
    run(str(PY), ["-m", "desktop_env.providers.gravix.build_template", "--name", template], cwd=UPSTREAM)


def lane_budget_ms(task_count, max_steps):
    """Wall-clock budget for one episode: a healthy step is seconds, so 45s per
    step plus five minutes of setup is generous. A lane that exceeds its budget
    is killed and its unfinished tasks are simply never scored."""
    return task_count * (max_steps * 45_000 + 300_000)


def run_lane(meta, task_count, o, lane, errors):
    args = [
        "run.py", "--provider_name", "gravix", "--headless",
        "--test_all_meta_path", meta, "--model", o["model"], "--observation_type", o["observation"],
        "--max_steps", str(o["max_steps"]), "--result_dir", str(RUNS / f"lane-{lane}"),
    ]
    budget_s = lane_budget_ms(task_count, o["max_steps"]) / 1000
    try:
        proc = subprocess.Popen([str(PY)] + args, cwd=UPSTREAM, env=os.environ.copy())
        proc.wait(timeout=budget_s)
        if proc.returncode != 0:
            errors.append(f"{meta}: exited {proc.returncode}")
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        print(f"{meta}: lane exceeded its {round(budget_s / 60)}min budget — killed; unfinished tasks are unscored")
    except Exception as e:
        errors.append(f"{meta}: {e}")


def collect(o, runs=RUNS, results=RESULTS, upstream_commit=None):
    """Walk <result_dir>/<action_space>/<observation>/<model>/<domain>/<task>/ —
    the benchmark writes result.txt, recording.mp4 and traj.jsonl per task."""
    videos = results / "videos"
    videos.mkdir(parents=True, exist_ok=True)
    scores = {}
    recorded = 0

    def walk(directory):
        nonlocal recorded
        if not Path(directory).exists():
            return
        for entry in Path(directory).iterdir():
            if not entry.is_dir():
                continue
            if not (entry / "result.txt").exists():
                walk(entry)
                continue
            domain, task = entry.parent.name, entry.name
            try:
                score = float((entry / "result.txt").read_text().strip())
            except ValueError:
                score = -1
            scores[f"{domain}/{task}"] = score
            for src, suffix in (("recording.mp4", ".mp4"), ("traj.jsonl", ".traj.jsonl")):
                if (entry / src).exists():
                    shutil.copyfile(entry / src, videos / f"{domain}--{task}{suffix}")
                    if src == "recording.mp4":
                        recorded += 1

    walk(runs)  # lanes write runs/lane-N/pyautogui/... — recursion merges them
    scored = [s for s in scores.values() if s >= 0]
    return {
        "model": o["model"],
        "observation": o["observation"],
        "max_steps": o["max_steps"],
        "tasks_scored": len(scored),
        "success_rate": round(sum(scored) / len(scored), 4) if scored else None,
        "recordings": recorded,
        "upstream_commit": upstream_commit or capture("git", ["rev-parse", "HEAD"], cwd=UPSTREAM),
        "ran_at": datetime.now(timezone.utc).isoformat(),
        "scores": scores,
    }


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required infrastructure secret.")
    o = parse_options(sys.argv[1:])
    if o["clean"]:
        shutil.rmtree(UPSTREAM, ignore_errors=True)
        print("upstream clone and virtualenv removed; the template is server-side and kept")
        return 0
    key_env = model_key_env(o["model"])
    if not o["verify"] and key_env and not os.environ.get(key_env):
        raise RuntimeError(f"model {o['model']} needs {key_env} — the benchmark's agent calls the model directly. Run --verify to check the infrastructure without one.")

    RESULTS.mkdir(parents=True, exist_ok=True)
    clone_upstream()
    install_provider()
    # Content-addressed unless the operator pinned a name explicitly. Every
    # child resolves the template from this variable — set it once, here.
    template = TEMPLATE_OVERRIDE or template_name(
        UPSTREAM / "desktop_env" / "providers" / "gravix",
        UPSTREAM / "desktop_env" / "server",
    )
    os.environ["GRAVIX_OSWORLD_TEMPLATE"] = template
    ensure_python_env()
    ensure_template(template)

    if o["verify"]:
        # 1. Provider lifecycle: allocate → start → screenshot → accessibility
        #    tree → snapshot revert onto a fresh runtime → kill.
        run(str(PY), ["-m", "desktop_env.providers.gravix.smoke_test"], cwd=UPSTREAM)
        # 2. Real tasks through the benchmark's own environment and evaluator,
        #    recorded: no-op (expect 0), scripted completion (expect 1),
        #    infeasible answered FAIL (expect 1).
        run(str(PY), ["gravix_verify_tasks.py", str(RESULTS / "verify")], cwd=UPSTREAM)
        print("verify: infrastructure OK — results/verify/")
        return 0

    all_tasks = json.loads((UPSTREAM / "evaluation_examples" / "test_all.json").read_text())
    selection = select_tasks(all_tasks, o["tasks"], o["domain"])
    if not selection:
        raise RuntimeError(f"no tasks selected — unknown --domain {o['domain']!r}")
    # Upstream's runner treats any existing result in a lane's result_dir as a
    # completed task and silently skips it. Lanes are scratch space scoped to
    # one run — without a clean tree a re-run executes zero episodes and
    # collect() re-merges the previous run's artifacts as if they were new.
    shutil.rmtree(RUNS, ignore_errors=True)
    lanes = shard(selection, o["envs"])
    print(f"selection: {json.dumps(selection)} across {len(lanes)} lane(s)")
    errors = []
    threads = []
    for i, s in enumerate(lanes):
        meta = f"evaluation_examples/gravix_lane_{i}.json"
        (UPSTREAM / meta).write_text(json.dumps(s, indent=2) + "\n")
        t = threading.Thread(target=run_lane, args=(meta, sum(len(v) for v in s.values()), o, i, errors))
        t.start()
        threads.append(t)
    for t in threads:
        t.join()
    if errors:
        raise RuntimeError("; ".join(errors))

    summary = collect(o)
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    brief = {k: v for k, v in summary.items() if k != "scores"}
    print(f"summary: {json.dumps(brief)}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
