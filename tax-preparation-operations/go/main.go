// Tax preparation operations — Go port.
//
// Client organizers in, computed returns out — through the screen.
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

//go:embed tax_app.py
var appSource string

type organizer struct {
	TaxpayerID  string
	Wages       string
	Interest    string
	Dividends   string
	Withholding string
}

var data = []organizer{
	{TaxpayerID: "TP-10231", Wages: "87400", Interest: "312", Dividends: "1180", Withholding: "14200"},
	{TaxpayerID: "TP-10232", Wages: "45200", Interest: "88", Dividends: "0", Withholding: "5100"},
	{TaxpayerID: "TP-10233", Wages: "158900", Interest: "2410", Dividends: "8750", Withholding: "33500"},
}

var fields = []string{"taxpayer_id", "wages", "interest", "dividends", "withholding"}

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

func (o organizer) field(name string) string {
	switch name {
	case "taxpayer_id":
		return o.TaxpayerID
	case "wages":
		return o.Wages
	case "interest":
		return o.Interest
	case "dividends":
		return o.Dividends
	case "withholding":
		return o.Withholding
	}
	return ""
}

// bracketTax computes progressive-bracket tax — the real computation the
// fixture must reproduce exactly.
func bracketTax(income float64) float64 {
	brackets := [][2]float64{
		{11925, 0.10}, {48475, 0.12}, {103350, 0.22}, {197300, 0.24}, {250525, 0.32}, {1e18, 0.35},
	}
	tax, prev := 0.0, 0.0
	for _, b := range brackets {
		if income > prev {
			tax += (math.Min(income, b[0]) - prev) * b[1]
			prev = b[0]
		} else {
			break
		}
	}
	return math.Round(tax*100) / 100
}

type expectedReturn struct {
	income  float64
	tax     float64
	balance float64
}

func computeExpected(o organizer) expectedReturn {
	wages, _ := strconv.ParseFloat(o.Wages, 64)
	interest, _ := strconv.ParseFloat(o.Interest, 64)
	dividends, _ := strconv.ParseFloat(o.Dividends, 64)
	withholding, _ := strconv.ParseFloat(o.Withholding, 64)
	income := math.Round((wages+interest+dividends)*100) / 100
	tax := bracketTax(income)
	return expectedReturn{income: income, tax: tax, balance: math.Round((tax-withholding)*100) / 100}
}

func entryActions(anchors map[string][2]float64, o organizer) []map[string]any {
	actions := []map[string]any{}
	for _, field := range fields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": o.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["compute"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func verify(rows []map[string]any) (bool, string) {
	if len(rows) != len(data) {
		return false, fmt.Sprintf("MISMATCH — %d/%d returns", len(rows), len(data))
	}
	for i, o := range data {
		e := computeExpected(o)
		r := rows[i]
		for _, key := range []string{"income", "tax", "balance"} {
			got, _ := strconv.ParseFloat(fmt.Sprint(r[key]), 64)
			var want float64
			switch key {
			case "income":
				want = e.income
			case "tax":
				want = e.tax
			case "balance":
				want = e.balance
			}
			if math.Abs(got-want) > 0.005 {
				return false, fmt.Sprintf("MISMATCH — %s %s: %v vs %.2f", o.TaxpayerID, key, r[key], want)
			}
		}
	}
	return true, "EXACT — 3/3 returns: income, progressive-bracket tax, balance all match the independent computation"
}

func renderReport(rows []map[string]any, wall float64) string {
	out := "tax preparation operations — through the screen, the only way in\n"
	for _, r := range rows {
		income, _ := strconv.ParseFloat(fmt.Sprint(r["income"]), 64)
		tax, _ := strconv.ParseFloat(fmt.Sprint(r["tax"]), 64)
		balance, _ := strconv.ParseFloat(fmt.Sprint(r["balance"]), 64)
		kind := "due"
		if balance < 0 {
			kind = "refund"
		}
		out += fmt.Sprintf("  %s: income $%.2f · tax $%.2f · %s $%.2f\n", r["taxpayer_id"], income, tax, kind, math.Abs(balance))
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
