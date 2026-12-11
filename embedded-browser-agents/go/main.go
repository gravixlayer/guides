// Embedded browser agents — Go port.
//
// One machine per user, live view, full isolation — every user sees exactly
// their own data.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 18000

type portalUser struct {
	email    string
	password string
	plan     string
	seats    string
	mrr      string
}

var users = []portalUser{
	{email: "maya@example.com", password: "maya-pass", plan: "growth", seats: "12", mrr: "480"},
	{email: "owen@example.com", password: "owen-pass", plan: "starter", seats: "3", mrr: "90"},
	{email: "priya@example.com", password: "priya-pass", plan: "scale", seats: "40", mrr: "2100"},
}

type agentResult struct {
	User             string
	Plan             string
	Seats            string
	MRR              string
	LiveView         string
	IsolationCorrect bool
}

// runUserAgent runs one embedded-agent session: the user's own machine signs
// in as them and reads their account. Isolation is structural — separate machines.
func runUserAgent(m machine, user portalUser) (agentResult, error) {
	if err := m.writeFile("/workspace/portal.py", portalSource); err != nil {
		return agentResult{}, fmt.Errorf("write portal: %w", err)
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"}, 15); err != nil {
		return agentResult{}, err
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)}, 60)
	if err != nil {
		return agentResult{}, err
	}
	if !ready.success {
		return agentResult{}, fmt.Errorf("portal never became ready")
	}

	browserID, err := m.browserOpen()
	if err != nil {
		return agentResult{}, err
	}
	defer m.browserClose(browserID)

	liveView := ""
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		return agentResult{}, err
	}
	// mint after navigation — browser-internal start pages cannot be captured
	if v, err := m.browserView(browserID, "watch"); err == nil {
		liveView = v
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", isTrue, 10000, "login render"); err != nil {
		return agentResult{}, err
	}
	if err := m.browserFill(browserID, "#user", user.email); err != nil {
		return agentResult{}, err
	}
	if err := m.browserFill(browserID, "#password", user.password); err != nil {
		return agentResult{}, err
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { s, _ := v.(string); return s == user.password }, 5000, "fill settling"); err != nil {
		return agentResult{}, err
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		return agentResult{}, err
	}
	if err := pollEval(m, browserID, "(document.getElementById('mrr')||{}).textContent || ''",
		func(v any) bool {
			s, _ := v.(string)
			if s == "" {
				return false
			}
			for _, ch := range s {
				if ch < '0' || ch > '9' {
					return false
				}
			}
			return true
		}, 10000, "account render"); err != nil {
		return agentResult{}, err
	}
	v, err := m.browserEvaluate(browserID, `JSON.stringify({
		who: document.getElementById("signed-in-as")?.textContent || "",
		plan: document.getElementById("plan")?.textContent || "",
		seats: document.getElementById("seats")?.textContent || "",
		mrr: document.getElementById("mrr")?.textContent || "",
	})`)
	if err != nil {
		return agentResult{}, err
	}
	raw, _ := v.(string)
	var parsed struct {
		Who   string `json:"who"`
		Plan  string `json:"plan"`
		Seats string `json:"seats"`
		MRR   string `json:"mrr"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return agentResult{}, fmt.Errorf("parse account: %w", err)
	}
	return agentResult{
		User:     user.email,
		Plan:     parsed.Plan,
		Seats:    parsed.Seats,
		MRR:      parsed.MRR,
		LiveView: liveView,
		IsolationCorrect: parsed.Who == user.email && parsed.Plan == user.plan &&
			parsed.Seats == user.seats && parsed.MRR == user.mrr,
	}, nil
}

func verdict(results []agentResult) bool {
	if len(results) != len(users) {
		return false
	}
	for _, r := range results {
		if !r.IsolationCorrect {
			return false
		}
	}
	return true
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

// runAll fans out the user sessions — one goroutine per machine.
func runAll(machines []machine) ([]agentResult, error) {
	results := make([]agentResult, len(users))
	errs := make([]error, len(users))
	var wg sync.WaitGroup
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			r, err := runUserAgent(m, users[i])
			if err != nil {
				errs[i] = err
				return
			}
			results[i] = r
		}(i, m)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return results, nil
}

func renderReport(results []agentResult, wallSeconds float64) string {
	out := "embedded browser agents — one machine per user, live view, full isolation\n"
	for _, r := range results {
		out += fmt.Sprintf("  %s: plan %s · seats %s · mrr %s — own data only\n", r.User, r.Plan, r.Seats, r.MRR)
	}
	liveViews := 0
	for _, r := range results {
		if r.LiveView != "" {
			liveViews++
		}
	}
	out += fmt.Sprintf("live view: minted for %d/%d sessions\n", liveViews, len(results))
	if verdict(results) {
		out += "correctness: VERIFIED — every user saw exactly their own data\n"
	} else {
		out += "correctness: ISOLATION BREACH\n"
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

var _ = strings.TrimSpace
