#!/usr/bin/env python3
"""Vibe-coding platform backend: prompt → running app → live preview.

Each user's project is a machine. The agent scaffolds the app, the dev
server runs inside, and snapshots keep the project warm — a returning user's
dev server is back in milliseconds. Same guide as typescript/ and go/.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import sys
import time

APP = 'import http.server, json, time\n\nclass App(http.server.BaseHTTPRequestHandler):\n    def log_message(self, *a): pass\n    def do_GET(self):\n        if self.path == "/healthz":\n            body = json.dumps({"status": "ok", "app": "fixture-shop"}).encode()\n            self.send_response(200)\n            self.send_header("Content-Type", "application/json")\n        elif self.path == "/":\n            body = b"""<html><body><h1>fixture-shop</h1><ul>\n<li>widget - $12</li><li>gadget - $34</li><li>doohickey - $56</li>\n</ul><div id=\'tagline\'>scaffolded by the agent, running in its own machine</div></body></html>"""\n            self.send_response(200)\n            self.send_header("Content-Type", "text/html")\n        else:\n            body = b"not found"\n            self.send_response(404)\n            self.send_header("Content-Type", "text/plain")\n        self.send_header("Content-Length", str(len(body)))\n        self.end_headers()\n        self.wfile.write(body)\n\nhttp.server.HTTPServer(("0.0.0.0", 13000), App).serve_forever()\n'


def scaffold_and_run(env):
    """Scaffold the app and boot its dev server. Returns the health proof."""
    env.run_command("sh", args=["-c", "mkdir -p /workspace/app"], timeout=15)
    env.file.write("/workspace/app/server.py", APP)
    # verified pattern: native background execution + curl readiness probing
    env.run_cmd("python3", args=["/workspace/app/server.py"], background=True)
    probe = "import urllib.request, time, sys\nfor _ in range(30):\n    try:\n        print(urllib.request.urlopen(\"http://127.0.0.1:13000/healthz\", timeout=2).read().decode())\n        sys.exit(0)\n    except Exception:\n        time.sleep(1)\nsys.exit(1)\n"
    env.file.write("/workspace/probe.py", probe)
    boot = env.run_cmd("python3", args=["/workspace/probe.py"], timeout=60)
    if not boot.success:
        raise RuntimeError(f"dev server failed to boot: {boot.stderr[-200:]}")
    page = env.run_cmd("python3", args=["-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/', timeout=5).read().decode())"], timeout=15)
    return {"healthy": '"ok"' in boot.stdout, "serving_html": "fixture-shop" in page.stdout}


def prove_warm_resume(env):
    """Pause, resume, re-probe — the warm-environment contract."""
    if not hasattr(env, "pause") or not hasattr(env, "resume"):
        raise RuntimeError("runtime does not expose pause/resume")
    env.pause()
    started = time.time()
    env.resume()
    page = env.run_cmd("python3", args=["-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/healthz', timeout=5).read().decode())"], timeout=15)
    return {"survived_pause": '"ok"' in page.stdout, "latency_ms": int((time.time() - started) * 1000)}


def render_report(scaffold, warm, wall_seconds):
    return "\n".join([
        f"scaffold: dev server {'healthy' if scaffold['healthy'] else 'UNHEALTHY'}, serving {'the app' if scaffold['serving_html'] else 'NOTHING'}",
        f"warm resume: dev server {'survived pause/resume' if warm['survived_pause'] else 'DIED on pause'} — resume latency {warm['latency_ms']}ms",
        f"wall-clock: {wall_seconds:.1f}s end-to-end",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()
    started = time.time()

    print("scaffolding the project into its machine…")
    env = gx.runtime.create(template="base-small")
    try:
        scaffold = scaffold_and_run(env)
        print("proving warm resume — pause, resume, still serving…")
        warm = prove_warm_resume(env)
        print("\n" + render_report(scaffold, warm, time.time() - started))
        return 0 if scaffold["healthy"] and scaffold["serving_html"] and warm["survived_pause"] else 1
    finally:
        try:
            env.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
