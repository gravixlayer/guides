// Continuous portal monitoring — Go port.
//
// One session, every transition, zero re-logins — the cadence IS the keep-alive.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 15000
const idleExpiryS = 20
const pollS = 6.0
const watchS = 78.0 // long enough for SHP-101 to reach "at hub" and the control to die twice over

// the control probe — self-validating: replays the captured token (must be
// rejected) and performs a fresh sign-in (must succeed); both must agree
const probeScript = `import sys, urllib.request, urllib.error, urllib.parse
cookie = sys.argv[1]
def get(path, cookie=None):
    req = urllib.request.Request('http://127.0.0.1:15000' + path)
    if cookie: req.add_header('Cookie', 'session=' + cookie)
    try:
        r = urllib.request.urlopen(req)
        return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
st, body = get('/dashboard', cookie)
dead = st == 401
data = urllib.parse.urlencode({'user': 'dispatcher@example.com', 'password': 'watch-closely'}).encode()
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): return None
opener = urllib.request.build_opener(NoRedirect)
try:
    opener.open(urllib.request.Request('http://127.0.0.1:15000/login', data=data))
    fresh = False
except urllib.error.HTTPError as e:
    fresh = e.code == 302
print('PROBE dead=%s fresh=%s replaystatus=%s' % (dead, fresh, st))
`

type transition struct {
	SID    string
	Status string
	At     float64
}

type watchResult struct {
	Transitions      []transition
	UnauthorizedCount int
	ReLoginCount     int
	FinalAgeSeconds  float64
	ControlDied      bool
}

// signIn authenticates the monitoring session through the portal login form.
func signIn(m machine, browserID string) error {
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		return err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", isTrue, 10000, "login render"); err != nil {
		return err
	}
	if err := m.browserFill(browserID, "#user", "dispatcher@example.com"); err != nil {
		return err
	}
	if err := m.browserFill(browserID, "#password", "watch-closely"); err != nil {
		return err
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { s, _ := v.(string); return s == "watch-closely" }, 5000, "fill settling"); err != nil {
		return err
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		return err
	}
	return pollEval(m, browserID, "(document.getElementById('signed-in-as')||{}).textContent || ''",
		func(v any) bool { s, _ := v.(string); return s == "dispatcher@example.com" }, 10000, "sign-in reaching dashboard")
}

// watch polls the dashboard on cadence for the watch window. Every poll is
// session activity — the cadence IS the keep-alive, which is the honest
// production shape: monitoring and keep-alive are the same act.
func watch(m machine, browserID string, watchSeconds float64) (watchResult, error) {
	seen := map[string]string{}
	result := watchResult{}
	started := time.Now()

	for time.Since(started).Seconds() < watchSeconds {
		if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/dashboard", portalPort)); err != nil {
			return result, err
		}
		v, err := m.browserEvaluate(browserID, `JSON.stringify({
			authed: !!document.getElementById("signed-in-as"),
			rows: [...document.querySelectorAll("tr.shipment")].map((tr) => ({
				sid: tr.querySelector(".sid")?.textContent || "",
				status: tr.querySelector(".status")?.textContent || "",
			})),
		})`)
		var parsed struct {
			Authed bool `json:"authed"`
			Rows   []struct {
				SID    string `json:"sid"`
				Status string `json:"status"`
			} `json:"rows"`
		}
		if err == nil {
			if raw, ok := v.(string); ok {
				json.Unmarshal([]byte(raw), &parsed)
			}
		}
		if !parsed.Authed {
			result.UnauthorizedCount++
			// the honest response to a lapse is loud failure or one re-login — never silent
			if err := signIn(m, browserID); err != nil {
				return result, err
			}
			result.ReLoginCount++
		} else {
			for _, row := range parsed.Rows {
				if prev, ok := seen[row.SID]; ok && prev != row.Status {
					result.Transitions = append(result.Transitions, transition{
						SID: row.SID, Status: row.Status, At: time.Since(started).Seconds(),
					})
				}
				seen[row.SID] = row.Status
			}
		}
		time.Sleep(time.Duration(pollS * float64(time.Second)))
	}

	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/session-info", portalPort)); err != nil {
		return result, err
	}
	v, err := m.browserEvaluate(browserID, "document.getElementById('session-age')?.textContent || '0'")
	if err == nil {
		if s, ok := v.(string); ok {
			result.FinalAgeSeconds, _ = strconv.ParseFloat(s, 64)
		}
	}
	return result, nil
}

func captureSessionCookie(m machine, browserID string) (string, error) {
	v, err := m.browserEvaluate(browserID, "document.cookie")
	if err != nil {
		return "", err
	}
	cookie, _ := v.(string)
	for _, part := range strings.Split(cookie, ";") {
		part = strings.TrimSpace(part)
		if strings.HasPrefix(part, "session=") {
			return strings.TrimPrefix(part, "session="), nil
		}
	}
	return "", fmt.Errorf("no session cookie after sign-in")
}

// controlIdleDeath probes the idle control session: the captured token must
// be rejected and a fresh sign-in must succeed — both must agree.
func controlIdleDeath(m machine, cookie string) bool {
	if err := m.writeFile("/workspace/probe.py", probeScript); err != nil {
		return false
	}
	probe, err := m.runCmd("python3", []string{"/workspace/probe.py", cookie}, 20)
	if err != nil {
		return false
	}
	line := strings.TrimSpace(probe.stdout)
	return strings.Contains(line, "dead=True") && strings.Contains(line, "fresh=True")
}

func verdict(result watchResult) (bool, bool, []transition) {
	s101 := []transition{}
	for _, t := range result.Transitions {
		if t.SID == "SHP-101" {
			s101 = append(s101, t)
		}
	}
	continuous := result.UnauthorizedCount == 0 && result.ReLoginCount == 0
	correct := continuous && len(s101) >= 2 && result.ControlDied
	return correct, continuous, s101
}

func isTrue(v any) bool { b, _ := v.(bool); return b }

func pollEval(m machine, browserID, expression string, expect func(any) bool, timeoutMs int, label string) error {
	deadline := time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)
	var last any
	var lastErr error
	for time.Now().Before(deadline) {
		v, err := m.browserEvaluate(browserID, expression)
		if err != nil {
			lastErr = err
		} else {
			last = v
			if expect(v) {
				return nil
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	if lastErr != nil {
		return fmt.Errorf("%s: never observed expected state (last error: %v)", label, lastErr)
	}
	return fmt.Errorf("%s: never observed expected state (last: %v)", label, last)
}

func renderReport(result watchResult, wallSeconds float64) string {
	correct, continuous, s101 := verdict(result)
	out := "continuous portal monitoring — one session, every transition, zero re-logins\n"
	out += fmt.Sprintf("watch window: %.0fs at %.0fs cadence — session idle-expiry %ds\n", watchS, pollS, idleExpiryS)
	for _, t := range result.Transitions {
		out += fmt.Sprintf("  %.0fs: %s → %s\n", t.At, t.SID, t.Status)
	}
	out += fmt.Sprintf("SHP-101 transitions captured: %d\n", len(s101))
	out += fmt.Sprintf("continuity: %d unauthorized lapses, %d re-logins\n", result.UnauthorizedCount, result.ReLoginCount)
	out += fmt.Sprintf("control (idle session): %s\n", map[bool]string{true: "died as designed — expiry is real", false: "STILL ALIVE — expiry broken"}[result.ControlDied])
	if continuous {
		out += "the cadence was the keep-alive — no separate heartbeat needed\n"
	}
	if correct {
		out += "correctness: VERIFIED — continuous monitoring with zero lapses\n"
	} else {
		out += "correctness: FAILED\n"
	}
	out += fmt.Sprintf("wall-clock: %.1fs", wallSeconds)
	return out
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
