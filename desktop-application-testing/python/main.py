"""Desktop application testing — Python port.

Intent-driven cases executed through pixels, outcomes verified in the
application's own behavior log.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TEST_CASES = [
    {"name": "addition", "keys": ["7", "+", "5", "="], "expect": "12"},
    {"name": "multiplication", "keys": ["C", "6", "*", "8", "="], "expect": "48"},
    {"name": "subtraction", "keys": ["C", "9", "-", "4", "="], "expect": "5"},
    {"name": "divide by zero shows error, not a number", "keys": ["C", "5", "/", "0", "="], "expect": "error"},
    {"name": "clear resets state — stray input after clear does not chain", "keys": ["C", "C", "2", "+", "2", "="], "expect": "4"},
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "calc_app.py")) as fh:
        return fh.read()


def verify_suite(results):
    passed = sum(1 for i, c in enumerate(TEST_CASES) if i < len(results) and results[i] == c["expect"])
    exact = passed == len(TEST_CASES) and len(results) == len(TEST_CASES)
    detail = (f"EXACT — all {len(TEST_CASES)} intent-driven cases pass, pixels only"
              if exact else f"MISMATCH — {passed}/{len(TEST_CASES)} cases pass")
    return exact, detail, passed


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — CalcDesk 2 under test…")
    machine = gx.runtime.create(template="desktop-small")
    runtime_id = machine.runtime_id if hasattr(machine, "runtime_id") else machine["runtime_id"]
    desktop = gx.runtime.desktop

    def sh(cmd, timeout=30):
        return gx.runtime.run_cmd(runtime_id, "sh", args=["-c", cmd], timeout=timeout)

    def stdout_of(r):
        return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

    try:
        desktop.enable(runtime_id)
        time.sleep(8)

        sh("mkdir -p /tmp/aut")
        gx.runtime.file.write(runtime_id, "/tmp/aut/calc.py", load_app())
        sh("cd /tmp/aut && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 calc.py > calc.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/aut/anchors.json")).strip())

        print(f"executing {len(TEST_CASES)} intent-driven cases — one batch each…")
        for case in TEST_CASES:
            actions = []
            for k in case["keys"]:
                x, y = anchors[k]
                actions.append({"kind": "click", "x": x, "y": y})
                actions.append({"kind": "wait", "ms": 130})
            desktop.act(runtime_id, actions, settle_ms=300, timeout_ms=15000)
            print(f"  executed: {case['name']}")

        raw = stdout_of(sh("cat /tmp/aut/results.jsonl 2>/dev/null")).strip()
        results = [json.loads(l)["result"] for l in raw.split("\n") if l.strip()] if raw else []

        wall = time.time() - started
        exact, detail, passed = verify_suite(results)
        print()
        lines = [
            "desktop application testing — intent in, verdicts out, pixels throughout",
            f"cases executed: {len(results)}/{len(TEST_CASES)}",
        ]
        for i, c in enumerate(TEST_CASES):
            got = results[i] if i < len(results) else "nothing"
            lines.append(f"  {'pass' if i < len(results) and results[i] == c['expect'] else 'FAIL'} · {c['name']} — expected {c['expect']}, got {got}")
        lines += [f"correctness: {detail}", f"wall-clock: {wall:.1f}s"]
        print("\n".join(lines))
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
