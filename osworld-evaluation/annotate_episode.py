#!/usr/bin/env python3
"""Annotate an OSWorld episode recording with the task instruction and
per-step action captions from its trajectory.

The raw capture shows a desktop; the information content of an eval video
is intent versus outcome, and intent lives in the trajectory. This burns
both into the video itself: a top banner with the task instruction for the
whole run, and bottom captions that follow the agent step by step.

Caption timing is proportional: trajectory inter-step pacing is compressed
uniformly into the video timeline. Approximately aligned, not frame-exact
— the value is the sequence, not the millisecond. ffmpeg has no drawtext
on minimal builds, so captions are burned with PIL in a streaming
decode/encode pipeline — no ffmpeg filter dependencies.

Usage: annotate_episode.py <recording.mp4> <traj.jsonl> <instruction> <out.mp4>
"""
import json, re, subprocess, sys

def probe(video):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0",
                          "-show_entries", "stream=width,height,r_frame_rate", "-show_entries", "format=duration",
                          "-of", "json", video], capture_output=True, text=True).stdout
    d = json.loads(out)
    s = d["streams"][0]
    num, den = s["r_frame_rate"].split("/")
    return s["width"], s["height"], float(num) / float(den), float(d["format"]["duration"])

def parse_steps(traj):
    steps = []
    for line in open(traj):
        try:
            d = json.loads(line)
        except json.JSONDecodeError:
            continue
        if "step_num" not in d:
            continue
        action = d.get("action", "")
        if action.strip() in ("DONE", "FAIL", "WAIT"):
            caption = f"agent declares {action.strip()}"
        else:
            m = re.search(r"#\s*(.+)", action)
            intent = (m.group(1).strip() if m else "")[:70]
            call = ""
            for ln in action.splitlines():
                ln = ln.strip()
                if ln.startswith("pyautogui."):
                    call = ln[:60]; break
            caption = f"{intent} | {call}" if intent else call
        clicks = [(int(m.group(1)), int(m.group(2)))
                  for m in re.finditer(r"pyautogui\.(?:click|moveTo|dragTo)\((\d+),\s*(\d+)", action)]
        steps.append((d["step_num"], caption[:110], clicks))
    return steps

def fonts():
    from PIL import ImageFont
    for path in ("/System/Library/Fonts/Helvetica.ttc",
                 "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                 "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(path, 26), ImageFont.truetype(path, 24)
        except OSError:
            continue
    return ImageFont.load_default(), ImageFont.load_default()

def main():
    from PIL import Image, ImageDraw
    video, traj, instruction, out = sys.argv[1:5]
    w, h, fps, dur = probe(video)
    steps = parse_steps(traj)
    n = max(len(steps), 1)
    lead = dur * 0.04
    span = (dur - lead) * 0.96 / n

    def caption_at(t):
        if not steps or t < lead:
            return None, []
        i = int((t - lead) / span)
        if i >= n:
            i = n - 1
        num, cap, clicks = steps[i]
        return f"step {num}/{n}:  {cap}", clicks

    banner = f"TASK: {instruction}"
    f_top, f_cap = fonts()

    dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE)
    enc = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                            "-s", f"{w}x{h}", "-r", str(round(fps, 3)), "-i", "-",
                            "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p",
                            "-movflags", "+faststart", "-an", out], stdin=subprocess.PIPE)

    frame_bytes = w * h * 3
    idx = 0
    while True:
        buf = dec.stdout.read(frame_bytes)
        if len(buf) < frame_bytes:
            break
        t = idx / fps
        idx += 1
        cap, clicks = caption_at(t)
        if cap is None and not clicks and idx % 3:  # skip redundant re-render on static frames
            enc.stdin.write(buf); continue
        im = Image.frombytes("RGB", (w, h), buf)
        dr = ImageDraw.Draw(im)
        # instruction banner
        tw = dr.textlength(banner, font=f_top)
        dr.rectangle([(w - tw) / 2 - 12, 8, (w - tw) / 2 + tw + 12, 48], fill=(0, 0, 0))
        dr.text(((w - tw) / 2, 14), banner, font=f_top, fill=(255, 255, 255))
        # click markers: red ring + center dot at each executed pointer position,
        # in screen coordinates — the video is the screen, so the mapping is 1:1.
        for cx, cy in clicks:
            if 0 <= cx < w and 0 <= cy < h:
                for rr, col in ((20, (255, 40, 40)), (16, (255, 255, 255))):
                    dr.ellipse([(cx - rr, cy - rr), (cx + rr, cy + rr)], outline=col, width=3)
                dr.ellipse([(cx - 4, cy - 4), (cx + 4, cy + 4)], fill=(255, 40, 40))
        # step caption
        if cap:
            cw = dr.textlength(cap, font=f_cap)
            dr.rectangle([(w - cw) / 2 - 10, h - 52, (w - cw) / 2 + cw + 10, h - 14], fill=(0, 0, 0))
            dr.text(((w - cw) / 2, h - 44), cap, font=f_cap, fill=(255, 220, 60))
        enc.stdin.write(im.tobytes())

    enc.stdin.close(); enc.wait()
    dec.stdout.close(); dec.wait()
    print(f"{out}: {idx} frames, {n} captions over {dur:.1f}s")

if __name__ == "__main__":
    main()
