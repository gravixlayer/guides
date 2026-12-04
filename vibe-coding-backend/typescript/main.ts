#!/usr/bin/env tsx
/**
 * Vibe-coding platform backend: prompt → running app → live preview.
 *
 * The shape behind every vibe-coding product: each user's project is a
 * machine. The agent scaffolds the app, the dev server runs inside, the
 * preview URL is the product surface, and snapshots keep the project warm —
 * a returning user's dev server is back in milliseconds, not minutes.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The scaffolded
 * app is a deterministic fixture; production swaps in the model's output.
 *
 *   npm start
 */

/** The scaffolded app: a real python web app with live-reload-shaped behavior
 *  — the fixture stands in for model-generated code. */
export const APP = `import http.server, json, time

class App(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == "/healthz":
            body = json.dumps({"status": "ok", "app": "fixture-shop"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
        elif self.path == "/":
            body = b"""<html><body><h1>fixture-shop</h1><ul>
<li>widget - $12</li><li>gadget - $34</li><li>doohickey - $56</li>
</ul><div id='tagline'>scaffolded by the agent, running in its own machine</div></body></html>"""
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
        else:
            body = b"not found"
            self.send_response(404)
            self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

http.server.HTTPServer(("0.0.0.0", 13000), App).serve_forever()
`;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  pause?(): Promise<unknown>;
  resume?(): Promise<unknown>;
  kill(): Promise<unknown>;
}

/** Scaffold an app project into a machine and start its dev server. Returns
 *  the probe that proves the server is live. */
export async function scaffoldAndRun(env: RuntimeLike): Promise<{ healthy: boolean; servingHtml: boolean }> {
  await env.runCmd("sh", { args: ["-c", "mkdir -p /workspace/app"], timeout: 15 });
  await env.file.write("/workspace/app/server.py", APP);
  // verified pattern: native background execution + curl readiness probing
  await env.runCmd("python3", { args: ["/workspace/app/server.py"], background: true } as any);
  // readiness probing with the tool guaranteed present: python3 itself.
  // the probe is a written file, not inline -c — uniform across SDKs
  const probe = "import urllib.request, time, sys\nfor _ in range(30):\n    try:\n        print(urllib.request.urlopen(\"http://127.0.0.1:13000/healthz\", timeout=2).read().decode())\n        sys.exit(0)\n    except Exception:\n        time.sleep(1)\nsys.exit(1)\n";
  await env.file.write("/workspace/probe.py", probe);
  const boot = await env.runCmd("python3", { args: ["/workspace/probe.py"], timeout: 60 });
  if (!boot.success) throw new Error(`dev server failed to boot: ${boot.stderr.slice(-200)}`);
  const page = await env.runCmd("python3", { args: ["-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/', timeout=5).read().decode())"], timeout: 15 });
  return { healthy: boot.stdout.includes('"ok"'), servingHtml: page.stdout.includes("fixture-shop") };
}

/** The warm-resume contract: pause the project machine, resume it later, and
 *  the dev server is still serving — no rebuild, no cold start. */
export async function proveWarmResume(env: RuntimeLike): Promise<{ survivedPause: boolean; latencyMs: number }> {
  if (!env.pause || !env.resume) throw new Error("runtime does not expose pause/resume");
  await env.pause();
  const started = Date.now();
  await env.resume();
  const page = await env.runCmd("python3", { args: ["-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/healthz', timeout=5).read().decode())"], timeout: 15 });
  return { survivedPause: page.stdout.includes('"ok"'), latencyMs: Date.now() - started };
}

export function renderReport(scaffold: { healthy: boolean; servingHtml: boolean }, warm: { survivedPause: boolean; latencyMs: number }, wallSeconds: number): string {
  return [
    `scaffold: dev server ${scaffold.healthy ? "healthy" : "UNHEALTHY"}, serving ${scaffold.servingHtml ? "the app" : "NOTHING"}`,
    `warm resume: dev server ${warm.survivedPause ? "survived pause/resume" : "DIED on pause"} — resume latency ${warm.latencyMs}ms`,
    `wall-clock: ${wallSeconds.toFixed(1)}s end-to-end`,
  ].join("\n");
}
