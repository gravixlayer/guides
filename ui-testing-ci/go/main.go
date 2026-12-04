// End-to-end UI testing in CI — real browser walkthroughs of a checkout flow
// inside an ephemeral runtime, red-then-green like a real pull request.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret.
//
//	go run .    runs the suite against the buggy build, then the fixed one
//
// The artifact: a failing check with screenshot evidence, then the same check
// passing — the exact shape reviewers see on a PR.
package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var template = envOr("GUIDE_TEMPLATE", "browser-medium")

const workdir = "/workspace/shop"

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// appSource is the demo application — original, self-contained, one file per version.
func appSource(version string) string {
	// v1 bug: the checkout form never validates the email field, so orders
	// with a blank email are accepted — the suite's assertion catches it.
	validation := ""
	if version == "fixed" {
		validation = "    if \"@\" not in email:\n        return \"email required\", 422"
	}
	return fmt.Sprintf(`from flask import Flask, request, jsonify
app = Flask(__name__)

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:40px auto">
<h1>Checkout</h1>
<form id="checkout" method="post" action="javascript:void(0)">
  <label>Email <input id="email" name="email" type="text"></label><br><br>
  <label>Card <input id="card" name="card" type="text" maxlength="16"></label><br><br>
  <button id="place-order" type="button"
    onclick="fetch('/order',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:document.getElementById('email').value,card:document.getElementById('card').value})})
      .then(r=>r.text().then(t=>{document.getElementById('result').textContent = r.ok ? 'Order confirmed: '+t : 'Rejected: '+t}))">
    Place order</button>
</form>
<p id="result" role="status"></p>
</body></html>"""

@app.route("/")
def index():
    return PAGE

@app.route("/order", methods=["POST"])
def order():
    data = request.get_json(force=True)
    email = data.get("email", "")
%s
    return jsonify({"order_id": "ord_781", "email": email})

app.run(host="127.0.0.1", port=8000)
`, validation)
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type browser interface {
	open(runtimeID string, headless bool) (string, error)
	navigate(runtimeID, browserID, url string) error
	fill(runtimeID, browserID string, target map[string]string, text string) error
	click(runtimeID, browserID string, target map[string]string) error
	evaluate(runtimeID, browserID, expression string) (any, error)
	screenshot(runtimeID, browserID string) (string, error)
	close(runtimeID, browserID string)
}

func serveApp(s machine, version string) error {
	if err := s.writeFile(workdir+"/app.py", appSource(version)); err != nil {
		return err
	}
	if _, err := s.runCmd("sh", []string{"-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"}, 240); err != nil {
		return err
	}
	if _, err := s.runCmd("sh", []string{"-c", fmt.Sprintf("[ -f %[1]s/app.pid ] && kill $(cat %[1]s/app.pid) 2>/dev/null; sleep 1; nohup python3 %[1]s/app.py > %[1]s/app.log 2>&1 & echo $! > %[1]s/app.pid; echo launched", workdir)}, 30); err != nil {
		return err
	}
	for i := 0; i < 40; i++ {
		probe, err := s.runCmd("sh", []string{"-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"}, 15)
		if err == nil && strings.Contains(probe.stdout, "up") {
			return nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	logtail, _ := s.runCmd("sh", []string{"-c", fmt.Sprintf("tail -5 %s/app.log 2>/dev/null || echo no-log", workdir)}, 15)
	tail := logtail.stdout
	if len(tail) > 300 {
		tail = tail[len(tail)-300:]
	}
	return fmt.Errorf("app never came up — app.log tail: %s", tail)
}

func evalText(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case map[string]any:
		for _, k := range []string{"result", "value", "text"} {
			if s, ok := t[k].(string); ok {
				return s
			}
		}
		b, _ := json.Marshal(t)
		return string(b)
	}
	return fmt.Sprint(v)
}

type flowResult struct {
	step   string
	ok     bool
	detail string
}

func runSuite(b browser, runtimeID, browserID string) (bool, []flowResult) {
	results := []flowResult{}
	record := func(step string, ok bool, detail string) {
		results = append(results, flowResult{step, ok, detail})
	}
	func() {
		defer func() {
			if r := recover(); r != nil {
				record("execution", false, fmt.Sprint(r))
			}
		}()
		must := func(err error, step string) {
			if err != nil {
				record(step, false, err.Error())
				panic(err)
			}
		}
		must(b.navigate(runtimeID, browserID, "http://127.0.0.1:8000/"), "navigate to /")
		record("navigate to /", true, "")
		must(b.fill(runtimeID, browserID, map[string]string{"by": "css", "value": "#email"}, "not-an-email"), "fill #email")
		record("fill #email with an invalid address", true, "")
		must(b.fill(runtimeID, browserID, map[string]string{"by": "css", "value": "#card"}, "4242424242424242"), "fill #card")
		record("fill #card with a test number", true, "")
		must(b.click(runtimeID, browserID, map[string]string{"by": "css", "value": "#place-order"}), "click #place-order")
		record("click #place-order", true, "")
		// synchronize on the outcome, never the clock: the click's fetch resolves
		// when it resolves — poll the result element with a bounded budget
		text := ""
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			raw, err := b.evaluate(runtimeID, browserID, "document.getElementById('result').textContent")
			if err == nil {
				text = evalText(raw)
				if len(text) > 0 {
					break
				}
			}
			time.Sleep(200 * time.Millisecond)
		}
		rejected := strings.Contains(text, "Rejected")
		detail := text
		if len(detail) > 80 {
			detail = detail[:80]
		}
		record("assert the order is rejected", rejected, "result text: "+detail)
		data, err := b.screenshot(runtimeID, browserID)
		if err == nil {
			dir := envOr("ARTIFACT_DIR", "artifacts")
			os.MkdirAll(dir, 0o755)
			name := "check-fail.png"
			if rejected {
				name = "check-pass.png"
			}
			if raw, err := base64.StdEncoding.DecodeString(data); err == nil {
				os.WriteFile(filepath.Join(dir, name), raw, 0o644)
			}
		}
	}()
	pass := len(results) > 0
	for _, r := range results {
		if !r.ok {
			pass = false
		}
	}
	return pass, results
}

func report(pass bool, results []flowResult) {
	for _, r := range results {
		mark := "✓"
		if !r.ok {
			mark = "✗"
		}
		line := fmt.Sprintf("  %s %s", mark, r.step)
		if r.detail != "" {
			line += " — " + r.detail
		}
		fmt.Println(line)
	}
	status := "PASS"
	if !pass {
		status = "FAIL"
	}
	fmt.Printf("check result: %s\n", status)
}

type outcome struct {
	buggyPass bool
	fixedPass bool
}

func run(create func() (machine, error), b browser) outcome {
	sandbox, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create: %v\n", err)
		os.Exit(1)
	}
	var browserID string
	defer func() {
		if browserID != "" {
			b.close(sandbox.id(), browserID)
		}
		if err := sandbox.kill(); err != nil {
			fmt.Fprintf(os.Stderr, "cleanup failure: %s: %v\n", sandbox.id(), err)
		}
	}()

	if err := serveApp(sandbox, "buggy"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	browserID, err = b.open(sandbox.id(), true)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: open browser: %v\n", err)
		os.Exit(1)
	}

	fmt.Println("check run 1/2 — pull request build (contains the defect)…")
	buggyPass, buggyResults := runSuite(b, sandbox.id(), browserID)
	report(buggyPass, buggyResults)

	fmt.Println("\ncheck run 2/2 — after the fix lands…")
	if err := serveApp(sandbox, "fixed"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fixedPass, fixedResults := runSuite(b, sandbox.id(), browserID)
	report(fixedPass, fixedResults)

	return outcome{buggyPass, fixedPass}
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	create, b, err := newSdkClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	o := run(create, b)
	status := func(p bool) string {
		if p {
			return "PASS"
		}
		return "FAIL"
	}
	fmt.Printf("\nsummary: PR build %s → fixed build %s\n", status(o.buggyPass), status(o.fixedPass))
	// the artifact contract: red then green
	if !o.buggyPass && o.fixedPass {
		os.Exit(0)
	}
	os.Exit(1)
}
