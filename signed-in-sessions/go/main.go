// Signed-in persistent sessions: authenticate once, fan out everywhere.
// Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"
)

const portalFixture = `import http.server, urllib.parse, hmac, hashlib

USERS = {"ops@example.com": "correct-horse"}
SECRET = b"fixture-signing-key"

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig

def verify(token):
    if "--" not in token:
        return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user if hmac.compare_digest(sig, expect) else None

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def session_user(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return verify(urllib.parse.unquote(part[len("session="):]))
        return None
    def do_GET(self):
        user = self.session_user()
        if self.path == "/login":
            self.page("""<html><body><h1>Nexus Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/account":
            if user:
                self.page(f"<html><body><h2>Account</h2><div id='signed-in-as'>{user}</div><div id='account-data'>balance: $48,210.55</div></body></html>")
            else:
                self.page("<html><body>login required</body></html>", 401)
        else:
            self.page("<html><body><a href='/account'>account</a></body></html>")
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}; Path=/")
                self.send_header("Location", "/account")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 13000), Portal).serve_forever()
`

const portalPort = 13000
const workerCount = 3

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
	ip() string
	kill() error
}

func css(sel string) elementTarget { return elementTarget{by: "css", value: sel} }

func extractText(value any) string {
	switch v := value.(type) {
	case string:
		return v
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

// startPortal starts the fixture — native background + readiness probing.
func startPortal(m machine) error {
	if err := m.writeFile("/workspace/portal.py", portalFixture); err != nil {
		return err
	}
	if _, err := m.runCmd("python3", []string{"/workspace/portal.py"}, 0, true); err != nil {
		return err
	}
	if err := m.writeFile("/workspace/probe.sh", fmt.Sprintf("curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:%d/login\n", portalPort)); err != nil {
		return err
	}
	ready, err := m.runCmd("sh", []string{"/workspace/probe.sh"}, 60, false)
	if err != nil {
		return err
	}
	if !ready.success {
		return fmt.Errorf("portal never became ready")
	}
	return nil
}

var tokenRe = regexp.MustCompile(`session=([^;]+)`)

// signInAndCaptureToken signs in for real and captures the portable session token.
func signInAndCaptureToken(primary machine) (string, error) {
	browserID, err := primary.browserOpen()
	if err != nil {
		return "", err
	}
	defer primary.browserClose(browserID) //nolint:errcheck

	if err := primary.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		return "", err
	}
	if err := primary.browserFill(browserID, css("#user"), "ops@example.com"); err != nil {
		return "", err
	}
	if err := primary.browserFill(browserID, css("#password"), "correct-horse"); err != nil {
		return "", err
	}
	// fills are async in the page — verify they landed before submitting,
	// or the click races them and the portal sees an empty form
	landed := false
	for attempt := 0; attempt < 10; attempt++ {
		v, verr := primary.browserEvaluate(browserID, "document.querySelector('#password').value")
		if verr == nil && extractText(v) == "correct-horse" {
			landed = true
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	if !landed {
		return "", fmt.Errorf("form fill never landed in the page")
	}
	if err := primary.browserClick(browserID, css("#signin")); err != nil {
		return "", err
	}

	// readiness probing: poll for the session cookie
	for attempt := 0; attempt < 20; attempt++ {
		result, err := primary.browserEvaluate(browserID, "document.cookie")
		if err != nil {
			return "", err
		}
		if match := tokenRe.FindStringSubmatch(extractText(result)); len(match) == 2 {
			return match[1], nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	return "", fmt.Errorf("sign-in produced no session token")
}

type workerResult struct {
	user    string
	balance string
}

// workerAccessesAccount injects the token and reaches authenticated state — no login.
func workerAccessesAccount(worker machine, token string) (workerResult, error) {
	// the worker runs the portal fixture locally — validation is stateless,
	// so the token minted on the primary verifies here with zero shared state
	if err := startPortal(worker); err != nil {
		return workerResult{}, err
	}
	browserID, err := worker.browserOpen()
	if err != nil {
		return workerResult{}, err
	}
	defer worker.browserClose(browserID) //nolint:errcheck

	// same origin first — cookies are origin-scoped
	if err := worker.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		return workerResult{}, err
	}
	if _, err := worker.browserEvaluate(browserID, fmt.Sprintf(`document.cookie = "session=%s; path=/"`, token)); err != nil {
		return workerResult{}, err
	}
	if err := worker.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/account", portalPort)); err != nil {
		return workerResult{}, err
	}

	expr := `JSON.stringify({user: document.getElementById("signed-in-as")?.textContent || "",balance: document.getElementById("account-data")?.textContent || ""})`
	for attempt := 0; attempt < 20; attempt++ {
		result, err := worker.browserEvaluate(browserID, expr)
		if err != nil {
			return workerResult{}, err
		}
		raw := extractText(result)
		var parsed map[string]string
		if json.Unmarshal([]byte(raw), &parsed) == nil && parsed["user"] != "" {
			return workerResult{user: parsed["user"], balance: parsed["balance"]}, nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	return workerResult{}, fmt.Errorf("worker never reached authenticated state")
}

func renderReport(token string, workers []workerResult, wallSeconds float64) string {
	short := token
	if len(short) > 8 {
		short = short[:8]
	}
	lines := []string{
		fmt.Sprintf("sign-in events: 1 — worker sessions: %d, all authenticated", len(workers)),
		fmt.Sprintf("session token: captured once, injected %d times (%s…)", len(workers), short),
	}
	for i, w := range workers {
		lines = append(lines, fmt.Sprintf("  worker %d: signed in as %s, sees \"%s\"", i+1, w.user, w.balance))
	}
	lines = append(lines, fmt.Sprintf("wall-clock: %.1fs — parallel workers, zero additional logins", wallSeconds))
	return strings.Join(lines, "\n")
}

// fanOut runs worker sessions in parallel against the shared token.
func fanOut(workers []machine, token string) ([]workerResult, error) {
	results := make([]workerResult, len(workers))
	errs := make([]error, len(workers))
	var wg sync.WaitGroup
	for i, w := range workers {
		wg.Add(1)
		go func(i int, w machine) {
			defer wg.Done()
			r, err := workerAccessesAccount(w, token)
			results[i] = r
			errs[i] = err
		}(i, w)
	}
	wg.Wait()
	out := []workerResult{}
	for i, err := range errs {
		if err == nil {
			out = append(out, results[i])
		}
	}
	if len(out) != len(workers) {
		for _, err := range errs {
			if err != nil {
				return out, err
			}
		}
	}
	return out, nil
}
