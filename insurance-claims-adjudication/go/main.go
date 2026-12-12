// Insurance claims adjudication — Go port.
//
// Examiner-side platform work, exact: deductible/cap chain, boundaries included.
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

//go:embed adj_app.py
var appSource string

type claim struct {
	ClaimID       string
	PolicyNo      string
	LossAmount    string
	Deductible    string
	CoverageLimit string
}

var data = []claim{
	{ClaimID: "CLM-90011", PolicyNo: "POL-3301", LossAmount: "18500", Deductible: "1000", CoverageLimit: "100000"},
	{ClaimID: "CLM-90012", PolicyNo: "POL-3302", LossAmount: "950", Deductible: "1000", CoverageLimit: "50000"},
	{ClaimID: "CLM-90013", PolicyNo: "POL-3303", LossAmount: "260000", Deductible: "5000", CoverageLimit: "200000"},
	{ClaimID: "CLM-90014", PolicyNo: "POL-3304", LossAmount: "1000", Deductible: "1000", CoverageLimit: "100000"},
}

var fields = []string{"claim_id", "policy_no", "loss_amount", "deductible", "coverage_limit"}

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

func (c claim) field(name string) string {
	switch name {
	case "claim_id":
		return c.ClaimID
	case "policy_no":
		return c.PolicyNo
	case "loss_amount":
		return c.LossAmount
	case "deductible":
		return c.Deductible
	case "coverage_limit":
		return c.CoverageLimit
	}
	return ""
}

type adjudication struct {
	payment float64
	outcome string
}

// adjudicateOf — the deductible/coverage-limit chain, exact:
// at or under deductible is denied; net over the cap pays the cap (partial);
// otherwise the net loss pays in full.
func adjudicateOf(c claim) adjudication {
	loss, _ := strconv.ParseFloat(c.LossAmount, 64)
	deductible, _ := strconv.ParseFloat(c.Deductible, 64)
	limit, _ := strconv.ParseFloat(c.CoverageLimit, 64)
	if loss <= deductible {
		return adjudication{payment: 0.0, outcome: "denied"}
	}
	net := loss - deductible
	if net > limit {
		return adjudication{payment: math.Round(limit*100) / 100, outcome: "partial"}
	}
	return adjudication{payment: math.Round(net*100) / 100, outcome: "approved"}
}

func entryActions(anchors map[string][2]float64, c claim) []map[string]any {
	actions := []map[string]any{}
	for _, field := range fields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": c.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["adjudicate"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func verify(rows []map[string]any) (bool, string) {
	if len(rows) != len(data) {
		return false, fmt.Sprintf("MISMATCH — %d/%d decisions", len(rows), len(data))
	}
	for i, c := range data {
		e := adjudicateOf(c)
		r := rows[i]
		if r["outcome"] != e.outcome {
			return false, fmt.Sprintf("MISMATCH — %s outcome %v vs %s", c.ClaimID, r["outcome"], e.outcome)
		}
		got, _ := strconv.ParseFloat(fmt.Sprint(r["payment"]), 64)
		if math.Abs(got-e.payment) > 0.005 {
			return false, fmt.Sprintf("MISMATCH — %s payment %v vs %.2f", c.ClaimID, r["payment"], e.payment)
		}
	}
	return true, "EXACT — 4/4 claims: outcomes and payments match the independent adjudication, boundaries included"
}

func renderReport(rows []map[string]any, wall float64) string {
	out := "insurance claims adjudication — examiner-side platform work, exact\n"
	for _, r := range rows {
		payment, _ := strconv.ParseFloat(fmt.Sprint(r["payment"]), 64)
		out += fmt.Sprintf("  %s: %s — payment $%.2f\n", r["claim_id"], r["outcome"], payment)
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
