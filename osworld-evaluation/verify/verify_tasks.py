"""Infrastructure verification for OSWorld on Gravix Layer — no model key needed.

Three probes run real benchmark tasks through the benchmark's own DesktopEnv
and evaluator, each recorded in-guest exactly as a real evaluation is:

  noop      vs_code/276cc624  no action, DONE            expected score 0.0
  oracle    vs_code/276cc624  scripted UI completion     expected score 1.0
  infeasible os/b3d4a89c      answers FAIL               expected score 1.0

Together they show the evaluator discriminating in both directions on a
desktop that boots from the same snapshot for every episode. Exit code is
non-zero if any probe's score differs from its expectation.

Usage (from the upstream OSWorld checkout, with the guide's virtualenv):
    python verify_tasks.py <output_dir>
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from desktop_env.desktop_env import DesktopEnv

VSCODE_TASK = "evaluation_examples/examples/vs_code/276cc624-87ea-4f08-ab93-f770e3790175.json"
INFEASIBLE_TASK = "evaluation_examples/examples/os/b3d4a89c-53f2-4d6b-8b6a-541fb5d205fa.json"

# A scripted stand-in for an agent, fixed to this task. Current VS Code
# raises first-run onboarding (a sign-in nudge, then a theme picker — both
# modal); the template suppresses it via pre-seeded user state, so on the
# shipped image the first two clicks are inert no-ops in the editor. They
# stay in the sequence anyway: on an unsuppressed image they clear the
# flow exactly as a person would — the buttons are at (1314, 791) and
# (1366, 791) on the deterministic 1920x1080 layout — so the probe passes
# either way and its step screenshots show whatever the editor actually
# presented. Then: open the user settings JSON through the command palette
# and paste the setting in.
# Clipboard paste avoids the editor's bracket auto-closing mangling typed JSON.
ORACLE_STEPS = [
    "import pyautogui, time; time.sleep(9); pyautogui.click(1314, 791); time.sleep(2.5)",
    "import pyautogui, time; pyautogui.click(1366, 791); time.sleep(2.5)",
    "import pyautogui, time; pyautogui.hotkey('ctrl', 'shift', 'p'); time.sleep(1.5)",
    "import pyautogui, time; pyautogui.typewrite('Preferences: Open User Settings (JSON)', interval=0.02); time.sleep(1.5)",
    "import pyautogui, time; pyautogui.press('enter'); time.sleep(3)",
    (
        "import pyautogui, subprocess, time; "
        "subprocess.run(['xclip', '-selection', 'clipboard'], input=b'{\\n  \"editor.wordWrapColumn\": 50\\n}\\n', check=True); "
        "pyautogui.hotkey('ctrl', 'a'); pyautogui.hotkey('ctrl', 'v'); time.sleep(1); "
        "pyautogui.hotkey('ctrl', 's'); time.sleep(2)"
    ),
]

PROBES = [
    ("noop", VSCODE_TASK, ["DONE"], 0.0),
    ("oracle", VSCODE_TASK, ORACLE_STEPS + ["DONE"], 1.0),
    ("infeasible", INFEASIBLE_TASK, ["FAIL"], 1.0),
]


def run_probe(env: DesktopEnv, name: str, task_path: str, actions: list[str], out: Path) -> dict:
    task = json.loads(Path(task_path).read_text())
    probe_dir = out / name
    probe_dir.mkdir(parents=True, exist_ok=True)
    started = time.time()
    obs = env.reset(task_config=task)
    reset_s = time.time() - started
    env.controller.start_recording()
    for i, action in enumerate(actions, 1):
        obs, _, done, _ = env.step(action)
        if obs.get("screenshot"):
            (probe_dir / f"step_{i}.png").write_bytes(obs["screenshot"])
        if done:
            break
    score = float(env.evaluate())
    env.controller.end_recording(str(probe_dir / "recording.mp4"))
    return {
        "probe": name,
        "task": task["id"],
        "instruction": task["instruction"],
        "actions": len(actions),
        "score": score,
        "reset_s": round(reset_s, 1),
        "episode_s": round(time.time() - started, 1),
        "recording": (probe_dir / "recording.mp4").exists(),
    }


def main() -> int:
    out = Path(sys.argv[1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    env = DesktopEnv(provider_name="gravix", action_space="pyautogui", headless=True,
                     os_type="Ubuntu", require_a11y_tree=False)
    results = []
    try:
        for name, task_path, actions, expected in PROBES:
            r = run_probe(env, name, task_path, actions, out)
            r["expected"] = expected
            r["pass"] = r["score"] == expected
            results.append(r)
            print(json.dumps(r), flush=True)
    finally:
        env.close()
    (out / "verify.json").write_text(json.dumps(results, indent=2) + "\n")
    return 0 if all(r["pass"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
