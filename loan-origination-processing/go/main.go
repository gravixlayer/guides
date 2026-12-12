// Loan origination processing — Go port.
//
// Intake into the LOS through the screen — real DTI, the 43% boundary exact.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

//go:embed los_app.py
var appSource string

type application struct {
	ApplicationID string
	Borrower      string
	AnnualIncome  string
	MonthlyDebt   string
	LoanAmount    string
}

var data = []application{
	{ApplicationID: "LN-55201", Borrower: "R. Calloway", AnnualIncome: "96000", MonthlyDebt: "2400", LoanAmount: "385000"},
	{ApplicationID: "LN-55202", Borrower: "S. Delacroix", AnnualIncome: "58000", MonthlyDebt: "2650", LoanAmount: "290000"},
	{ApplicationID: "LN-55203", Borrower: "M. Ferreira", AnnualIncome: "120000", MonthlyDebt: "4300", LoanAmount: "475000"},
}

var fields = []string{"application_id", "borrower", "annual_income", "monthly_debt", "loan_amount"}

type machine interface {
	kill()
	writeFile(path, content string) error
	runCmd(cmd string, args []string, timeoutSeconds int) (cmdResult, error)
	enableDisplay() error
	act(actions []map[string]any, settleMs, timeoutMs int) error
	waitStable(stableMs, timeoutMs int) error
}

type cmdResult struct {
	stdout  string
	success bool
}

func (a application) field(name string) string {
	switch name {
	case "application_id":
		return a.ApplicationID
	case "borrower":
		return a.Borrower
	case "annual_income":
		return a.AnnualIncome
	case "monthly_debt":
		return a.MonthlyDebt
	case "loan_amount":
		return a.LoanAmount
	}
	return ""
}

// dtiOf — debt-to-income as a percentage of monthly income, the real
// underwriting computation.
func dtiOf(a application) float64 {
	debt, _ := strconv.ParseFloat(a.MonthlyDebt, 64)
	income, _ := strconv.ParseFloat(a.AnnualIncome, 64)
	return math.Round(debt/(income/12.0)*100*100) / 100
}

// decisionOf — the 43% boundary, exact.
func decisionOf(a application) string {
	if dtiOf(a) > 43.0 {
		return "refer"
	}
	return "eligible"
}

func entryActions(anchors map[string][2]float64, a application) []map[string]any {
	actions := []map[string]any{}
	for _, field := range fields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": a.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["submit"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func verify(rows []map[string]any) (bool, string) {
	if len(rows) != len(data) {
		return false, fmt.Sprintf("MISMATCH — %d/%d pipeline records", len(rows), len(data))
	}
	for i, a := range data {
		r := rows[i]
		gotDTI, _ := strconv.ParseFloat(fmt.Sprint(r["dti"]), 64)
		if math.Abs(gotDTI-dtiOf(a)) > 0.005 {
			return false, fmt.Sprintf("MISMATCH — %s dti %v vs %.2f", a.ApplicationID, r["dti"], dtiOf(a))
		}
		if r["decision"] != decisionOf(a) {
			return false, fmt.Sprintf("MISMATCH — %s decision %v vs %s", a.ApplicationID, r["decision"], decisionOf(a))
		}
	}
	return true, "EXACT — 3/3 applications: DTI and threshold decisions match the independent computation"
}

func renderReport(rows []map[string]any, wall float64) string {
	out := "loan origination processing — through the screen, the only way in\n"
	for _, r := range rows {
		out += fmt.Sprintf("  %s — %s: dti %v%% · %s\n", r["application_id"], r["borrower"], r["dti"], r["decision"])
	}
	_, detail := verify(rows)
	out += fmt.Sprintf("correctness: %s\nwall-clock: %.1fs", detail, wall)
	return out
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseRegister(raw string) ([]map[string]any, error) {
	rows := []map[string]any{}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			return nil, fmt.Errorf("parse row: %w", err)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
