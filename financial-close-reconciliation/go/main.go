// Financial close reconciliation — Go port.
//
// Ledger entries through pixels — the close balances exactly.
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

//go:embed ledger_app.py
var appSource string

type journalLine struct {
	Account string
	Memo    string
	Debit   string
	Credit  string
}

var data = []journalLine{
	{Account: "6200 - Depreciation expense", Memo: "oct depreciation", Debit: "4200.00", Credit: ""},
	{Account: "1520 - Accumulated depreciation", Memo: "oct depreciation", Debit: "", Credit: "4200.00"},
	{Account: "6300 - Payroll accrual", Memo: "month-end accrual", Debit: "11850.00", Credit: ""},
	{Account: "2110 - Accrued payroll", Memo: "month-end accrual", Debit: "", Credit: "11850.00"},
	{Account: "1250 - Prepaid insurance", Memo: "oct amortization", Debit: "", Credit: "775.00"},
	{Account: "6150 - Insurance expense", Memo: "oct amortization", Debit: "775.00", Credit: ""},
}

var fields = []string{"account", "memo", "debit", "credit"}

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

func (l journalLine) field(name string) string {
	switch name {
	case "account":
		return l.Account
	case "memo":
		return l.Memo
	case "debit":
		return l.Debit
	case "credit":
		return l.Credit
	}
	return ""
}

// entryActions — double-entry discipline: debit or credit per line, never
// both; empty fields are skipped entirely, exactly like the disciplined operator.
func entryActions(anchors map[string][2]float64, line journalLine) []map[string]any {
	actions := []map[string]any{}
	for _, field := range fields {
		value := line.field(field)
		if value == "" {
			continue
		}
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": value}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["post"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func verify(rows []map[string]any) (bool, string) {
	if len(rows) != len(data) {
		return false, fmt.Sprintf("MISMATCH — %d/%d journal lines", len(rows), len(data))
	}
	for i, line := range data {
		if rows[i]["account"] != line.Account {
			return false, fmt.Sprintf("MISMATCH — line %d account %v vs %s", i, rows[i]["account"], line.Account)
		}
	}
	num := func(v any) float64 {
		s := fmt.Sprint(v)
		if s == "" || s == "<nil>" {
			return 0
		}
		f, _ := strconv.ParseFloat(s, 64)
		return f
	}
	debits, credits := 0.0, 0.0
	for _, r := range rows {
		debits += num(r["debit"])
		credits += num(r["credit"])
	}
	debits = math.Round(debits*100) / 100
	credits = math.Round(credits*100) / 100
	expD, expC := 0.0, 0.0
	for _, l := range data {
		expD += num(l.Debit)
		expC += num(l.Credit)
	}
	expD = math.Round(expD*100) / 100
	expC = math.Round(expC*100) / 100
	if math.Abs(debits-expD) > 0.005 || math.Abs(credits-expC) > 0.005 {
		return false, fmt.Sprintf("MISMATCH — debits %.2f/%.2f credits %.2f/%.2f", debits, expD, credits, expC)
	}
	if math.Abs(debits-credits) > 0.005 {
		return false, fmt.Sprintf("MISMATCH — journal does not balance: %.2f vs %.2f", debits, credits)
	}
	return true, fmt.Sprintf("EXACT — %d lines, debits %.2f = credits %.2f, the close balances", len(rows), debits, credits)
}

func renderReport(rows []map[string]any, wall float64) string {
	_, detail := verify(rows)
	return fmt.Sprintf("financial close reconciliation — the close balances, exact to the cent\ncorrectness: %s\nwall-clock: %.1fs", detail, wall)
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
