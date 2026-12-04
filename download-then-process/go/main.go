// Download-then-process in one machine — end-to-end.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret. Everything else is
// provisioned by this program, inside one runtime:
//
//  1. a synthetic vendor portal (Python stdlib, no dependencies) is written
//     into the sandbox and started on localhost
//  2. a browser signs in and downloads three CSV reports
//  3. the files land in the same machine — no transfer, no second system
//  4. the same machine parses them into one summary dataset
//  5. artifacts come back: results/summary.json plus the raw downloads
//
// The runtime is destroyed on every path, including failure.
//
//	export GRAVIXLAYER_API_KEY=...
//	go run .
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

const template = "browser-small"
const portalURL = "http://127.0.0.1:8080"
const downloadTimeoutMS = 30_000

var reports = []string{"report-1.csv", "report-2.csv", "report-3.csv"}

func css(value string) elementTarget { return elementTarget{By: "css", Value: value} }

type elementTarget struct {
	By    string
	Value string
}

type downloadEntry struct {
	Filename string
	State    string
	Path     string
	Bytes    int64
}

// machine is everything the orchestration needs from one sandbox —
// injectable in tests, backed by the SDK in production.
type machine interface {
	id() string
	writeFile(path, content string) error
	readFile(path string) (string, error)
	runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error)
	browserOpen(headless bool) (string, error)
	browserNavigate(browserID, url string) (bool, error)
	browserEvaluate(browserID, expression string) (any, error)
	browserFill(browserID string, target elementTarget, text string) error
	browserClick(browserID string, target elementTarget) error
	browserDownloads(browserID, waitName string, timeoutMS int) ([]downloadEntry, error)
	kill() error
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

func sleepMS(ms int) { time.Sleep(time.Duration(ms) * time.Millisecond) }

// waitFor polls an in-page expression until it yields expected, or fails with
// the last observed value — the correctness of a step is the page's state,
// confirm outcomes rather than assuming them.
func waitFor(s machine, browserID, expression string, expected any, timeoutMS int, label string) error {
	deadline := time.Now().Add(time.Duration(timeoutMS) * time.Millisecond)
	var last any
	for time.Now().Before(deadline) {
		v, err := s.browserEvaluate(browserID, expression)
		if err == nil {
			last = v
			if fmt.Sprint(v) == fmt.Sprint(expected) {
				return nil
			}
		}
		sleepMS(250)
	}
	return fmt.Errorf("%s: no %v within %dms (last: %v)", label, expected, timeoutMS, last)
}

// The synthetic vendor portal: a login form, a reports page, and three CSV
// downloads generated from 120 seeded invoices. Original code for this guide.
const portal = `import http.server, csv, io, random
random.seed(42)
ROWS = [["invoice_id","vendor","amount","status"]]
for i in range(1, 121):
    ROWS.append([f"INV-{1000+i}", random.choice(["acme-supplies","northwind","globex"]),
                 round(random.uniform(50, 5000), 2), random.choice(["paid","pending","overdue"])])
def csv_bytes(n):
    buf = io.StringIO(); w = csv.writer(buf)
    for r in ROWS[:1] + ROWS[(n-1)*40+1:n*40+1]: w.writerow(r)
    return buf.getvalue().encode()
LOGIN = b"""<html><body><h1>Vendor Portal</h1><form method=post action=/reports>
<input id=email name=email placeholder=email><input id=pw type=password name=pw placeholder=password>
<button id=signin type=submit>Sign in</button></form></body></html>"""
REPORTS = ("<html><body><h1>Reports</h1>" + "".join(
    f'<a class=dl href=/download/report-{n}.csv>report-{n}.csv</a><br>' for n in (1,2,3)) + "</body></html>").encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/download/report-"):
            n = int(self.path.split("-")[1][0]); body = csv_bytes(n)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv")
            self.send_header("Content-Disposition", f"attachment; filename=report-{n}.csv")
        elif self.path == "/reports": self.send_response(200); body = REPORTS
        else: self.send_response(200); body = LOGIN
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 8080), H).serve_forever()
`

// The analysis stage: stdlib Python over the exact files the browser
// downloaded, passed as arguments — no directory scanning, no guessing.
const analyzer = `import csv, json, sys
rows = []
for path in sys.argv[1:]:
    with open(path, newline="") as f:
        rows.extend(csv.DictReader(f))
out = {"invoices": len(rows), "total_amount": round(sum(float(r["amount"]) for r in rows), 2),
       "by_status": {}, "by_vendor": {}}
for r in rows:
    out["by_status"][r["status"]] = out["by_status"].get(r["status"], 0) + 1
    out["by_vendor"][r["vendor"]] = round(out["by_vendor"].get(r["vendor"], 0) + float(r["amount"]), 2)
print(json.dumps(out, indent=2, sort_keys=True))
`

func startPortal(s machine) error {
	if err := s.writeFile("/workspace/portal.py", portal); err != nil {
		return fmt.Errorf("write portal: %w", err)
	}
	if _, err := s.runCmd("python3", []string{"/workspace/portal.py"}, 0, true); err != nil {
		return fmt.Errorf("launch portal: %w", err)
	}
	ready, err := s.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", portalURL + "/",
	}, 60, false)
	if err != nil || !ready.success {
		return fmt.Errorf("portal did not start (curl exit %d)", ready.exitCode)
	}
	return nil
}

func signIn(s machine, browserID string) error {
	settled, err := s.browserNavigate(browserID, portalURL+"/")
	if err != nil || !settled {
		return fmt.Errorf("portal navigation did not settle")
	}
	if err := waitFor(s, browserID, "!!document.querySelector('#email')", true, 10_000, "login form render"); err != nil {
		return err
	}
	if err := s.browserFill(browserID, css("#email"), "ops@example.com"); err != nil {
		return err
	}
	if err := s.browserFill(browserID, css("#pw"), "demo-password"); err != nil {
		return err
	}
	if err := waitFor(s, browserID, "document.querySelector('#pw').value", "demo-password", 5_000, "form fill"); err != nil {
		return err
	}
	if err := s.browserClick(browserID, css("#signin")); err != nil {
		return err
	}
	if err := waitFor(s, browserID, "location.pathname", "/reports", 10_000, "sign-in navigation"); err != nil {
		return err
	}
	return waitFor(s, browserID, "document.querySelectorAll('a.dl').length", float64(len(reports)), 10_000, "reports page render")
}

func download(s machine, browserID, name string) (string, error) {
	if err := s.browserClick(browserID, css(fmt.Sprintf("a[href='/download/%s']", name))); err != nil {
		return "", err
	}
	entries, err := s.browserDownloads(browserID, name, downloadTimeoutMS)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if e.Filename == name && e.State == "completed" {
			fmt.Printf("download: %s → %s (%d bytes)\n", name, e.Path, e.Bytes)
			return e.Path, nil
		}
	}
	return "", fmt.Errorf("download %s did not complete: %v", name, entries)
}

// execute runs the whole lifecycle given a machine: portal up, sign in,
// download, analyze, pull artifacts — machine destroyed on every path.
func execute(s machine, outDir string) (string, error) {
	started := time.Now()
	defer func() {
		s.kill()
		fmt.Printf("runtime %s: destroyed\n", s.id())
	}()

	if err := startPortal(s); err != nil {
		return "", err
	}
	fmt.Printf("portal: serving on %s\n", portalURL)

	browserID, err := s.browserOpen(false)
	if err != nil {
		return "", fmt.Errorf("open browser: %w", err)
	}
	if err := signIn(s, browserID); err != nil {
		return "", err
	}
	fmt.Println("browser: signed in, reports page reached")

	paths := []string{}
	for _, name := range reports {
		p, err := download(s, browserID, name)
		if err != nil {
			return "", err
		}
		paths = append(paths, p)
	}

	if err := s.writeFile("/workspace/analyze.py", analyzer); err != nil {
		return "", err
	}
	analysis, err := s.runCmd("python3", append([]string{"/workspace/analyze.py"}, paths...), 0, false)
	if err != nil {
		return "", err
	}
	if !analysis.success {
		return "", fmt.Errorf("analysis failed (exit %d): %s", analysis.exitCode, analysis.stderr)
	}
	summary := analysis.stdout

	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(outDir, "summary.json"), []byte(summary+"\n"), 0o644); err != nil {
		return "", err
	}
	for i, name := range reports {
		content, err := s.readFile(paths[i])
		if err != nil {
			return "", fmt.Errorf("read %s: %w", name, err)
		}
		if err := os.WriteFile(filepath.Join(outDir, name), []byte(content), 0o644); err != nil {
			return "", err
		}
	}
	fmt.Printf("elapsed: %.1fs total\n", time.Since(started).Seconds())
	return summary, nil
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	m, err := newSdkMachine()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("runtime %s: created (%s)\n", m.id(), template)
	outDir := filepath.Join("..", "results", "go")
	summary, err := execute(m, outDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println(summary)
}

var _ = json.Marshal // json reserved for summary shape assertions in tests
