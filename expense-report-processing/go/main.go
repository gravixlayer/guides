// Expense report processing — Go port.
//
// Itemized multi-line entry through the portal, GL-validated, threshold-routed —
// the ledger exact.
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

const portalPort = 8471

type expenseLine struct {
	Category string `json:"category"`
	Amount   string `json:"amount"`
	Memo     string `json:"memo"`
}

type expenseReport struct {
	ReportID string        `json:"report_id"`
	Lines    []expenseLine `json:"lines"`
}

var reports = []expenseReport{
	{
		ReportID: "EXP-3301",
		Lines: []expenseLine{
			{Category: "TRAVEL", Amount: "412.50", Memo: "client site airfare"},
			{Category: "MEALS", Amount: "86.20", Memo: "team dinner"},
		},
	},
	{
		ReportID: "EXP-3302",
		Lines: []expenseLine{
			{Category: "LODGING", Amount: "689.00", Memo: "three nights Hilton"},
			{Category: "TRAVEL", Amount: "388.75", Memo: "airfare"},
			{Category: "MEALS", Amount: "142.30", Memo: "per diem"},
		},
	},
	{
		ReportID: "EXP-3303",
		Lines: []expenseLine{
			{Category: "SUPPLIES", Amount: "999.99", Memo: "ergonomic equipment"},
		},
	},
}

type ledgerReport struct {
	ReportID string  `json:"report_id"`
	Total    float64 `json:"total"`
	Routing  string  `json:"routing"`
}

type expectedReport struct {
	reportID string
	total    float64
	routing  string
}

func expectedTotals() []expectedReport {
	out := make([]expectedReport, 0, len(reports))
	for _, r := range reports {
		var total float64
		for _, l := range r.Lines {
			amt, _ := strconv.ParseFloat(l.Amount, 64)
			total += amt
		}
		routing := "auto-approved"
		if total >= 1000 {
			routing = "manager-review"
		}
		out = append(out, expectedReport{reportID: r.ReportID, total: total, routing: routing})
	}
	return out
}

func verifyLedger(ledger []ledgerReport) (bool, string) {
	expected := expectedTotals()
	if len(ledger) != len(expected) {
		return false, fmt.Sprintf("MISMATCH — %d/%d reports in ledger", len(ledger), len(expected))
	}
	for _, e := range expected {
		var found *ledgerReport
		for i := range ledger {
			if ledger[i].ReportID == e.reportID {
				found = &ledger[i]
				break
			}
		}
		if found == nil {
			return false, fmt.Sprintf("MISMATCH — %s missing", e.reportID)
		}
		if diff := found.Total - e.total; diff > 0.005 || diff < -0.005 {
			return false, fmt.Sprintf("MISMATCH — %s total %f vs %f", e.reportID, found.Total, e.total)
		}
		if found.Routing != e.routing {
			return false, fmt.Sprintf("MISMATCH — %s routing %s vs %s", e.reportID, found.Routing, e.routing)
		}
	}
	return true, fmt.Sprintf("EXACT — %d/3 reports: totals and threshold routing match, boundary included", len(ledger))
}

// enterReport submits one itemized report through the portal — lines keyed,
// the outcome read from the page.
func enterReport(m machine, browserID, token string, report expenseReport) (bool, error) {
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/report?token=%s", portalPort, token)); err != nil {
		return false, err
	}
	if err := pollEval(m, browserID, "!!document.getElementById('report-id')", func(v any) bool {
		b, _ := v.(bool)
		return b
	}, 10000, "report form"); err != nil {
		return false, err
	}
	if err := m.browserFill(browserID, "#report-id", report.ReportID); err != nil {
		return false, err
	}
	for i, line := range report.Lines {
		// category is a select — fill() types, so the value is set directly
		if _, err := m.browserEvaluate(browserID, fmt.Sprintf(`document.getElementById("cat%d").value = "%s"`, i, line.Category)); err != nil {
			return false, err
		}
		if err := m.browserFill(browserID, fmt.Sprintf("#amt%d", i), line.Amount); err != nil {
			return false, err
		}
		if err := m.browserFill(browserID, fmt.Sprintf("#memo%d", i), line.Memo); err != nil {
			return false, err
		}
	}
	if err := m.browserClick(browserID, "#submit-btn"); err != nil {
		return false, err
	}
	if err := pollEval(m, browserID, "document.body.textContent", func(v any) bool {
		s, _ := v.(string)
		return strings.Contains(s, "ACCEPTED") || strings.Contains(s, "REJECTED")
	}, 10000, report.ReportID+" response"); err != nil {
		return false, err
	}
	v, err := m.browserEvaluate(browserID, "document.body.textContent")
	if err != nil {
		return false, err
	}
	body, _ := v.(string)
	return strings.Contains(body, "ACCEPTED"), nil
}

func readLedger(m machine) ([]ledgerReport, error) {
	run, err := m.runCmd("sh", []string{"-c", "cat /tmp/exp/ledger.json 2>/dev/null"}, 10)
	if err != nil {
		return nil, err
	}
	raw := strings.TrimSpace(run.stdout)
	if raw == "" {
		return nil, nil
	}
	var ledger struct {
		Reports []ledgerReport `json:"reports"`
	}
	if err := json.Unmarshal([]byte(raw), &ledger); err != nil {
		return nil, fmt.Errorf("parse ledger: %w", err)
	}
	return ledger.Reports, nil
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
		time.Sleep(400 * time.Millisecond)
	}
	if lastErr != nil {
		return fmt.Errorf("%s: never observed expected state (last error: %v)", label, lastErr)
	}
	return fmt.Errorf("%s: never observed expected state (last: %v)", label, last)
}

// startPortal boots the fixture and polls for its token — the token write can
// race startup, so it is polled rather than slept.
func startPortal(m machine) (string, error) {
	if err := m.writeFile("/tmp/exp_portal.py", portalSource); err != nil {
		return "", fmt.Errorf("write portal: %w", err)
	}
	if _, err := m.runCmd("sh", []string{"-c", "cd /tmp && nohup python3 exp_portal.py > portal.log 2>&1 & sleep 2; echo up"}, 30); err != nil {
		return "", err
	}
	ready, err := m.runCmd("sh", []string{"-c",
		fmt.Sprintf("curl -s -o /dev/null -w '%%{http_code}' http://127.0.0.1:%d/ 2>/dev/null || echo 000", portalPort)}, 15)
	if err != nil {
		return "", err
	}
	if !strings.Contains(ready.stdout, "30") {
		return "", fmt.Errorf("portal fixture never became ready")
	}
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		run, err := m.runCmd("sh", []string{"-c", "cat /tmp/exp/token 2>/dev/null"}, 10)
		if err == nil {
			if tok := strings.TrimSpace(run.stdout); tok != "" {
				return tok, nil
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	return "", fmt.Errorf("portal never wrote its token")
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
