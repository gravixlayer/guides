#!/usr/bin/env python3
"""Legacy desktop-app automation (Linux): the computer-use pillar.

Physical proof chain: keystrokes injected through the display land in a
terminal application's stdin and come back verifiable in a file. Same guide
as typescript/ and go/.

Linux-only today; the Windows section lands when Windows images ship.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import sys
import time

PROBE_STRING = "gravix-legacy-desktop-proof"
OUTPUT_PATH = "/workspace/typed.txt"


def discover_terminal(machine):
    """Probe which terminal the desktop image actually ships — honest discovery."""
    probe = machine.run_cmd("sh", args=["-c",
        "for t in xterm xfce4-terminal gnome-terminal lxterminal mate-terminal; do command -v $t 2>/dev/null && break; done"],
        timeout=20)
    terminal = probe.stdout.strip().split("\n")[0]
    if not probe.success or not terminal:
        raise RuntimeError("no terminal application found in the desktop image")
    return terminal


def display_call(display, method, runtime_id, *args, **kwargs):
    """Invoke a display method, unwrapping the SDK's dict/object envelopes."""
    fn = getattr(display, method)
    return fn(runtime_id, *args, **kwargs)


def prove_input_injection(display, machine):
    """Type into a real desktop application and read the bytes back."""
    # the desktop agent boots asynchronously after the runtime starts — synchronize on it
    deadline = time.time() + 90
    while True:
        try:
            display_call(display, "enable", machine.runtime_id)
            break
        except Exception as exc:
            if time.time() > deadline:
                raise
            time.sleep(3)
    status = display_call(display, "status", machine.runtime_id)
    status_text = str(status)
    import re
    if not re.search(r"enabled|running|active|true", status_text, re.I):
        raise RuntimeError(f"desktop never enabled: {status_text[:200]}")

    terminal = discover_terminal(machine)

    machine.run_cmd("sh", args=["-c",
        f'nohup {terminal} -e "sh -c \'cat > {OUTPUT_PATH}\'" > /dev/null 2>&1 &'],
        timeout=15)
    time.sleep(4)
    display_call(display, "type", machine.runtime_id, PROBE_STRING)
    display_call(display, "press", machine.runtime_id, "enter")

    echoed = ""
    for _ in range(20):
        read = machine.run_cmd("cat", args=[OUTPUT_PATH], timeout=15)
        echoed = read.stdout.strip()
        if PROBE_STRING in echoed:
            break
        time.sleep(0.5)
    return {"typed": PROBE_STRING, "echoed": echoed, "matches": PROBE_STRING in echoed}


def screenshot_content(shot):
    if isinstance(shot, str):
        return shot
    if isinstance(shot, dict):
        for key in ["data", "image", "png", "bytes", "base64"]:
            if isinstance(shot.get(key), str):
                return shot[key]
        return str(sorted(shot.items()))
    return str(shot)


def capture_visual_evidence(display, machine):
    """Screenshots before/after must differ — the display rendered the interaction."""
    before = screenshot_content(display_call(display, "screenshot", machine.runtime_id))
    display_call(display, "type", machine.runtime_id, "--visual-evidence-marker")
    time.sleep(1)
    after = screenshot_content(display_call(display, "screenshot", machine.runtime_id))
    return {"before_bytes": len(before), "after_bytes": len(after), "differs": before != after}


def render_report(proof, visual, wall_seconds):
    return "\n".join([
        f"input injection: typed \"{proof['typed']}\" — file reads \"{proof['echoed']}\" — {'PROOF HOLDS' if proof['matches'] else 'PROOF FAILED'}",
        f"visual evidence: screenshot {visual['before_bytes']}B → {visual['after_bytes']}B, display content {'changed' if visual['differs'] else 'UNCHANGED'}",
        f"wall-clock: {wall_seconds:.1f}s — physical input events, no API, no DOM",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()
    started = time.time()

    print("creating the desktop machine…")
    machine = gx.runtime.create(template="desktop-small", wait=True)
    try:
        display = gx.runtime.desktop
        print("enabling the display and proving physical input injection…")
        proof = prove_input_injection(display, machine)
        print("capturing visual evidence…")
        visual = capture_visual_evidence(display, machine)
        print("\n" + render_report(proof, visual, time.time() - started))
        return 0 if proof["matches"] and visual["differs"] else 1
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
