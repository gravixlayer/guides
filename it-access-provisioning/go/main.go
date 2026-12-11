// IT access provisioning — Go port.
//
// Deprovisioning proven by denied access, not absence — the employee's own
// login is the only truth probe that matters.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"fmt"
	"strings"
	"sync"
	"time"
)

//go:embed consoles.py
var consolesSource string

const portalPort = 23000

type consoleApp struct {
	id       string
	password string
	endState string
}

var apps = []consoleApp{
	{id: "teamchat", password: "it-pass-1", endState: "deleted"},
	{id: "crmplus", password: "it-pass-2", endState: "deleted"},
	{id: "legacyhr", password: "it-pass-3", endState: "disabled"},
}

const employee = "departing@example.com"

// the truth probe: attempt the employee's own login — the only evidence that
// matters. absence of a row proves nothing; a denied login proves revocation.
const probeScript = `import sys, urllib.request, urllib.error, urllib.parse
app = sys.argv[1]
data = urllib.parse.urlencode({'user': 'departing@example.com', 'password': 'anything'}).encode()
req = urllib.request.Request('http://127.0.0.1:23000/%s/employee-login' % app, data=data)
try:
    r = urllib.request.urlopen(req)
    print('granted' if 'granted' in r.read().decode() else 'denied')
except urllib.error.HTTPError:
    print('denied')
except Exception as e:
    print('error')
`

// deprovision signs into one console as IT admin, clicks the deprovision
// action, and waits for the end state.
func deprovision(m machine, app consoleApp) (string, error) {
	browserID, err := m.browserOpen()
	if err != nil {
		return "", err
	}
	defer m.browserClose(browserID)

	base := fmt.Sprintf("http://127.0.0.1:%d/%s", portalPort, app.id)
	if err := m.browserNavigate(browserID, base+"/login"); err != nil {
		return "", err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", isTrue, 10000, "login render"); err != nil {
		return "", err
	}
	if err := m.browserFill(browserID, "#user", "itadmin@example.com"); err != nil {
		return "", err
	}
	if err := m.browserFill(browserID, "#password", app.password); err != nil {
		return "", err
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { s, _ := v.(string); return s == app.password }, 5000, "fill settling"); err != nil {
		return "", err
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		return "", err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('.deprovision')", isTrue, 10000, "user table after login"); err != nil {
		return "", err
	}
	if err := m.browserClick(browserID, "#deprovision"); err != nil {
		return "", err
	}
	endExpr := "document.querySelectorAll('.emp-row').length === 0"
	if app.endState == "disabled" {
		endExpr = "(document.querySelector('.emp-state')||{}).textContent === 'disabled'"
	}
	if err := pollEval(m, browserID, endExpr, isTrue, 10000, "end state "+app.endState); err != nil {
		return "", err
	}
	return app.endState, nil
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

// probeAccess attempts the employee login in every console — granted=true
// means the deprovisioning failed.
func probeAccess(m machine) (map[string]bool, error) {
	out := map[string]bool{}
	for _, app := range apps {
		run, err := m.runCmd("python3", []string{"/workspace/probe.py", app.id}, 15)
		if err != nil {
			return nil, err
		}
		out[app.id] = strings.Contains(run.stdout, "granted")
	}
	return out, nil
}

func verdict(endStates map[string]string, before, after map[string]bool) (bool, bool, bool) {
	baselineOK := true
	for _, v := range before {
		if !v {
			baselineOK = false
		}
	}
	revokedOK := true
	for _, v := range after {
		if v {
			revokedOK = false
		}
	}
	correct := baselineOK && revokedOK &&
		endStates["teamchat"] == "deleted" &&
		endStates["crmplus"] == "deleted" &&
		endStates["legacyhr"] == "disabled"
	return correct, baselineOK, revokedOK
}

// deprovisionAll fans out one browser lane per console.
func deprovisionAll(m machine) (map[string]string, error) {
	endStates := map[string]string{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	errs := make([]error, len(apps))
	for i, app := range apps {
		wg.Add(1)
		go func(i int, app consoleApp) {
			defer wg.Done()
			state, err := deprovision(m, app)
			if err != nil {
				errs[i] = err
				return
			}
			mu.Lock()
			endStates[app.id] = state
			mu.Unlock()
		}(i, app)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return endStates, nil
}

func renderReport(endStates map[string]string, before, after map[string]bool, wallSeconds float64) string {
	correct, baselineOK, revokedOK := verdict(endStates, before, after)
	out := "it access provisioning — deprovisioning proven by denied access\n"
	out += fmt.Sprintf("baseline probe: employee login granted in all consoles before: %v\n", baselineOK)
	for _, app := range apps {
		out += fmt.Sprintf("  %s: end state %s\n", app.id, endStates[app.id])
	}
	out += fmt.Sprintf("post-deprovision probe: access revoked everywhere: %v\n", revokedOK)
	if correct {
		out += "correctness: VERIFIED — the employee's own login is denied in all three consoles\n"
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
