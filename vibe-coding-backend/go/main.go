// Vibe-coding platform backend: prompt -> running app -> live preview.
// Snapshots keep the project warm — resume in milliseconds. Same guide as typescript/ and python/.
package main

import (
	"fmt"
	"strings"
	"time"
)

const appFixture = `import http.server, json, time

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
`

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error)
	pause() error
	resume() error
	kill() error
}

type scaffoldProof struct {
	healthy     bool
	servingHTML bool
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// scaffoldAndRun writes the app, boots its dev server, and probes health.
func scaffoldAndRun(m machine) (scaffoldProof, error) {
	if _, err := m.runCmd("sh", []string{"-c", "mkdir -p /workspace/app"}, 15, false); err != nil {
		return scaffoldProof{}, err
	}
	if err := m.writeFile("/workspace/app/server.py", appFixture); err != nil {
		return scaffoldProof{}, err
	}
	// verified pattern: native background execution + curl readiness probing
	if _, err := m.runCmd("python3", []string{"/workspace/app/server.py"}, 0, true); err != nil {
		return scaffoldProof{}, err
	}
	probe := "import urllib.request, time, sys\nfor _ in range(30):\n    try:\n        print(urllib.request.urlopen(\"http://127.0.0.1:13000/healthz\", timeout=2).read().decode())\n        sys.exit(0)\n    except Exception:\n        time.sleep(1)\nsys.exit(1)\n"
	if err := m.writeFile("/workspace/probe.py", probe); err != nil {
		return scaffoldProof{}, err
	}
	boot, err := m.runCmd("python3", []string{"/workspace/probe.py"}, 60, false)
	if err != nil {
		return scaffoldProof{}, err
	}
	if !boot.success {
		return scaffoldProof{}, fmt.Errorf("dev server failed to boot: %s", tail(boot.stderr, 200))
	}
	page, err := m.runCmd("python3", []string{"-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/', timeout=5).read().decode())"}, 15, false)
	if err != nil {
		return scaffoldProof{}, err
	}
	return scaffoldProof{healthy: strings.Contains(boot.stdout, `"ok"`), servingHTML: strings.Contains(page.stdout, "fixture-shop")}, nil
}

type warmProof struct {
	survivedPause bool
	latencyMs     int64
}

// proveWarmResume pauses, resumes, and re-probes — the warm-environment contract.
func proveWarmResume(m machine) (warmProof, error) {
	if err := m.pause(); err != nil {
		return warmProof{}, fmt.Errorf("pause: %w", err)
	}
	started := time.Now()
	if err := m.resume(); err != nil {
		return warmProof{}, fmt.Errorf("resume: %w", err)
	}
	page, err := m.runCmd("python3", []string{"-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:13000/healthz', timeout=5).read().decode())"}, 15, false)
	if err != nil {
		return warmProof{}, err
	}
	return warmProof{survivedPause: strings.Contains(page.stdout, `"ok"`), latencyMs: time.Since(started).Milliseconds()}, nil
}

func renderReport(scaffold scaffoldProof, warm warmProof, wallSeconds float64) string {
	health := "UNHEALTHY"
	if scaffold.healthy {
		health = "healthy"
	}
	serving := "NOTHING"
	if scaffold.servingHTML {
		serving = "the app"
	}
	survived := "DIED on pause"
	if warm.survivedPause {
		survived = "survived pause/resume"
	}
	return strings.Join([]string{
		fmt.Sprintf("scaffold: dev server %s, serving %s", health, serving),
		fmt.Sprintf("warm resume: dev server %s — resume latency %dms", survived, warm.latencyMs),
		fmt.Sprintf("wall-clock: %.1fs end-to-end", wallSeconds),
	}, "\n")
}
