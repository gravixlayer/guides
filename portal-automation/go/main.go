// Portal automation: one machine per portal, worked in parallel — sign in,
// file the claim, capture the confirmation number. Same guide as typescript/ and python/.
package main

import (
	"fmt"
	"strings"
	"sync"
	"time"
)

var carriers = []string{"meridian", "aegis", "sentinel"}

func portalFixture(carrier string, port int) string {
	// a stateful multi-step carrier-portal web app — same fixture as the other languages
	return strings.ReplaceAll(strings.ReplaceAll(portalTemplate, "{{CARRIER}}", fmt.Sprintf("%q", carrier)), "{{PORT}}", fmt.Sprint(port))
}

const portalTemplate = `import http.server, json, urllib.parse, uuid

CARRIER = {{CARRIER}}
SESSIONS = {}
CLAIMS = {}

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        if self.path == "/login":
            self.page(f"""<html><body><h1>{CARRIER} Carrier Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/claims/new" and self.authorized():
            self.page(f"""<html><body><h2>File a claim — {CARRIER}</h2>
<form method='POST' action='/claims/submit'>
<input name='policy' id='policy'/><input name='amount' id='amount'/>
<input name='description' id='description'/>
<button id='file-claim' type='submit'>File claim</button></form></body></html>""")
        elif self.path.startswith("/confirmations/") and self.authorized():
            cid = self.path.rsplit("/", 1)[-1]
            if cid in CLAIMS:
                self.page(f"<html><body><h2>Claim filed</h2><div id='confirmation-number'>{cid}</div><div id='carrier'>{CARRIER}</div></body></html>")
            else:
                self.page("not found", 404)
        else:
            self.page("<html><body>login required</body></html>", 401)
    def authorized(self):
        cookie = self.headers.get("Cookie", "")
        return any(s in cookie for s in SESSIONS)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            if form.get("user", [""])[0] == "adjuster" and form.get("password", [""])[0] == "correct-horse":
                token = uuid.uuid4().hex
                SESSIONS[token] = True
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}")
                self.send_header("Location", "/claims/new")
                self.end_headers()
            else:
                self.page("<html><body><div id='error'>bad credentials</div></body></html>", 403)
        elif self.path == "/claims/submit" and self.authorized():
            cid = uuid.uuid4().hex[:12].upper()
            CLAIMS[cid] = dict(form)
            self.send_response(302)
            self.send_header("Location", f"/confirmations/{cid}")
            self.end_headers()
        else:
            self.page("forbidden", 403)

http.server.HTTPServer(("127.0.0.1", {{PORT}}), Portal).serve_forever()
`

func parseArgs(argv []string) (int, error) {
	n := 3
	for i, a := range argv {
		if a == "--portals" && i+1 < len(argv) {
			fmt.Sscanf(argv[i+1], "%d", &n)
		}
	}
	if n < 1 || n > len(carriers) {
		return 0, fmt.Errorf("invalid --portals (1-%d)", len(carriers))
	}
	return n, nil
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type elementTarget struct {
	by    string
	value string
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error)
	browserOpen() (string, error)
	browserNavigate(browserID, url string) error
	browserFill(browserID string, target elementTarget, text string) error
	browserClick(browserID string, target elementTarget) error
	browserEvaluate(browserID, expression string) (any, error)
	browserClose(browserID string) error
	kill() error
}

type filedClaim struct {
	carrier      string
	confirmation string
	wallSeconds  float64
}

func css(sel string) elementTarget { return elementTarget{by: "css", value: sel} }

// fileClaim drives sign-in -> claim form -> confirmation capture in one portal's machine.
func fileClaim(m machine, carrier string, port int) (filedClaim, error) {
	started := time.Now()
	if _, err := m.runCmd("sh", []string{"-c", "mkdir -p /workspace/portal"}, 15, false); err != nil {
		return filedClaim{}, err
	}
	if err := m.writeFile("/workspace/portal/server.py", portalFixture(carrier, port)); err != nil {
		return filedClaim{}, err
	}
	// verified pattern: native background execution + curl readiness probing
	if _, err := m.runCmd("python3", []string{"/workspace/portal/server.py"}, 0, true); err != nil {
		return filedClaim{}, err
	}
	// the probe is a written script, not shell quoting — uniform across SDKs
	if err := m.writeFile("/workspace/probe.sh", fmt.Sprintf("curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:%d/login\n", port)); err != nil {
		return filedClaim{}, err
	}
	ready, err := m.runCmd("sh", []string{"/workspace/probe.sh"}, 60, false)
	if err != nil {
		return filedClaim{}, err
	}
	if !ready.success {
		return filedClaim{}, fmt.Errorf("%s: portal never became ready", carrier)
	}

	browserID, err := m.browserOpen()
	if err != nil {
		return filedClaim{}, fmt.Errorf("browser open: %w", err)
	}
	defer m.browserClose(browserID) //nolint:errcheck

	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", port)); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserFill(browserID, css("#user"), "adjuster"); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserFill(browserID, css("#password"), "correct-horse"); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserClick(browserID, css("#signin")); err != nil {
		return filedClaim{}, err
	}
	time.Sleep(1500 * time.Millisecond)

	if err := m.browserFill(browserID, css("#policy"), "POL-"+strings.ToUpper(carrier)+"-4471"); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserFill(browserID, css("#amount"), "12800.00"); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserFill(browserID, css("#description"), "water damage — warehouse roof, section C"); err != nil {
		return filedClaim{}, err
	}
	if err := m.browserClick(browserID, css("#file-claim")); err != nil {
		return filedClaim{}, err
	}
	time.Sleep(1500 * time.Millisecond)

	value, err := m.browserEvaluate(browserID, `document.getElementById("confirmation-number")?.textContent || ""`)
	if err != nil {
		return filedClaim{}, err
	}
	confirmation := extractText(value)
	if confirmation == "" {
		return filedClaim{}, fmt.Errorf("%s: no confirmation number — filing did not complete", carrier)
	}
	return filedClaim{carrier: carrier, confirmation: confirmation, wallSeconds: time.Since(started).Seconds()}, nil
}

// extractText unwraps the evaluate envelope — the SDK may return the bare
// value or a map carrying it.
func extractText(value any) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case map[string]any:
		if inner, ok := v["value"]; ok {
			return extractText(inner)
		}
		if inner, ok := v["result"]; ok {
			return extractText(inner)
		}
	}
	return ""
}

func renderReport(claims []filedClaim, wallSeconds float64) string {
	lines := []string{fmt.Sprintf("claims filed: %d portals in parallel", len(claims))}
	for _, c := range claims {
		lines = append(lines, fmt.Sprintf("  %s: confirmation %s", c.carrier, c.confirmation))
	}
	lines = append(lines, fmt.Sprintf("wall-clock: %.1fs — %d portals in the time of one", wallSeconds, len(claims)))
	return strings.Join(lines, "\n")
}

// runPortals files one claim per machine in parallel.
func runPortals(machines []machine) ([]filedClaim, error) {
	claims := make([]filedClaim, len(machines))
	errs := make([]error, len(machines))
	var wg sync.WaitGroup
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			c, err := fileClaim(m, carriers[i], 118080+i)
			claims[i] = c
			errs[i] = err
		}(i, m)
	}
	wg.Wait()
	filed := []filedClaim{}
	for i, err := range errs {
		if err == nil {
			filed = append(filed, claims[i])
		}
	}
	if len(filed) != len(machines) {
		for _, err := range errs {
			if err != nil {
				return filed, err
			}
		}
	}
	return filed, nil
}
