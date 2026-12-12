// Compliance evidence capture — Go port.
//
// Control states as structured audit proof — user access, security config,
// audit logging captured exactly.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

//go:embed console.py
var consoleSource string

const portalPort = 22000

type userRow struct {
	Email string `json:"email"`
	MFA   string `json:"mfa"`
}

var expectedUsers = []userRow{
	{Email: "maya@example.com", MFA: "mfa-enrolled"},
	{Email: "owen@example.com", MFA: "mfa-enrolled"},
	{Email: "priya@example.com", MFA: "mfa-pending"},
}

var expectedControls = map[string]string{
	"mfa-required":       "enforced",
	"session-timeout":    "30 minutes",
	"password-policy":    "14 chars, rotation 90d",
	"audit-enabled":      "enabled",
	"log-retention":      "365 days",
	"export-destination": "siem-primary",
}

const expectedMFAPendingCount = 1

type evidencePack struct {
	Users    []userRow
	Controls map[string]string
	Findings []string
}

// captureEvidence captures all three evidence surfaces as structured data.
func captureEvidence(m machine, browserID string) (evidencePack, error) {
	base := fmt.Sprintf("http://127.0.0.1:%d", portalPort)
	if err := m.browserNavigate(browserID, base+"/admin/users"); err != nil {
		return evidencePack{}, err
	}
	if err := pollEval(m, browserID, "document.querySelectorAll('tr.user-row').length",
		func(v any) bool { n, _ := v.(float64); return int(n) == 3 }, 10000, "users surface"); err != nil {
		return evidencePack{}, err
	}
	users, err := readJSON[[]userRow](m, browserID, `JSON.stringify(
		[...document.querySelectorAll("tr.user-row")].map((tr) => ({
			email: tr.querySelector(".email")?.textContent, mfa: tr.querySelector(".mfa")?.textContent,
		})))`)
	if err != nil {
		return evidencePack{}, err
	}

	controls := map[string]string{}
	for _, surface := range []string{"security", "audit"} {
		if err := m.browserNavigate(browserID, fmt.Sprintf("%s/admin/%s", base, surface)); err != nil {
			return evidencePack{}, err
		}
		if err := pollEval(m, browserID, "document.querySelectorAll('.control').length",
			func(v any) bool { n, _ := v.(float64); return n >= 2 }, 10000, surface+" surface"); err != nil {
			return evidencePack{}, err
		}
		rows, err := readJSON[[]struct {
			Control string `json:"control"`
			State   string `json:"state"`
		}](m, browserID, `JSON.stringify(
			[...document.querySelectorAll(".control")].map((el) => ({
				control: el.dataset.control, state: el.querySelector(".state")?.textContent,
			})))`)
		if err != nil {
			return evidencePack{}, err
		}
		for _, row := range rows {
			controls[row.Control] = row.State
		}
	}

	findings := []string{}
	for _, u := range users {
		if u.MFA != "mfa-enrolled" {
			findings = append(findings, u.Email+": MFA enrollment pending")
		}
	}
	return evidencePack{Users: users, Controls: controls, Findings: findings}, nil
}

// readJSON evaluates an expression expected to produce JSON and unmarshals it.
func readJSON[T any](m machine, browserID, expression string) (T, error) {
	var out T
	v, err := m.browserEvaluate(browserID, expression)
	if err != nil {
		return out, err
	}
	raw, _ := v.(string)
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return out, fmt.Errorf("parse page data: %w", err)
	}
	return out, nil
}

func verdict(pack evidencePack) bool {
	if len(pack.Users) != len(expectedUsers) {
		return false
	}
	for i, u := range pack.Users {
		if u != expectedUsers[i] {
			return false
		}
	}
	for k, v := range expectedControls {
		if pack.Controls[k] != v {
			return false
		}
	}
	return len(pack.Findings) == expectedMFAPendingCount
}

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

func renderReport(pack evidencePack, wallSeconds float64) string {
	out := "compliance evidence capture — control states as structured audit proof\n"
	out += fmt.Sprintf("evidence surfaces: user access (%d users) · security config · audit logging\n", len(pack.Users))
	out += fmt.Sprintf("controls captured: %d\n", len(pack.Controls))
	order := []string{"mfa-required", "session-timeout", "password-policy", "audit-enabled", "log-retention", "export-destination"}
	for _, k := range order {
		if v, ok := pack.Controls[k]; ok {
			out += fmt.Sprintf("  %s: %s\n", k, v)
		}
	}
	findings := "none"
	if len(pack.Findings) > 0 {
		findings = strings.Join(pack.Findings, "; ")
	}
	out += fmt.Sprintf("findings: %s\n", findings)
	if verdict(pack) {
		out += "correctness vs fixture truth: EXACT MATCH\n"
	} else {
		out += "correctness vs fixture truth: MISMATCH\n"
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
