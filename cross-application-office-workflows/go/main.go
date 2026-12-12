// Cross-application office workflows — Go port.
//
// Hours out of the tracker through a pixel-invoked export, invoices into the
// writer through pixel entry — amounts exact. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

//go:embed tracker_app.py
var trackerSource string

//go:embed invoicer_app.py
var invoicerSource string

type hoursRow struct {
	Consultant string `json:"consultant"`
	Client     string `json:"client"`
	Hours      string `json:"hours"`
	Rate       string `json:"rate"`
}

var hours = []hoursRow{
	{Consultant: "A. Whitfield", Client: "Meridian Bank", Hours: "12.5", Rate: "180"},
	{Consultant: "J. Okafor", Client: "Meridian Bank", Hours: "8", Rate: "150"},
	{Consultant: "A. Whitfield", Client: "Cypress Health", Hours: "6.25", Rate: "180"},
}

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

func exportButtonActions(anchor [2]float64) []map[string]any {
	return []map[string]any{
		{"kind": "click", "x": anchor[0], "y": anchor[1]},
		{"kind": "wait", "ms": 400},
	}
}

func invoiceEntryActions(anchors map[string][2]float64, row hoursRow) []map[string]any {
	actions := []map[string]any{}
	values := map[string]string{
		"client": row.Client, "consultant": row.Consultant, "hours": row.Hours, "rate": row.Rate,
	}
	for _, field := range []string{"client", "consultant", "hours", "rate"} {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": values[field]}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["save"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 250},
	)
	return actions
}

func expectedAmounts() []float64 {
	out := []float64{}
	for _, r := range hours {
		h, _ := strconv.ParseFloat(r.Hours, 64)
		rt, _ := strconv.ParseFloat(r.Rate, 64)
		out = append(out, math.Round(h*rt*100)/100)
	}
	return out
}

func expectedTotal() float64 {
	total := 0.0
	for _, a := range expectedAmounts() {
		total += a
	}
	return math.Round(total*100) / 100
}

func verifyInvoices(invoices []map[string]any) (bool, string) {
	amounts := []float64{}
	for _, inv := range invoices {
		v, _ := strconv.ParseFloat(fmt.Sprint(inv["amount"]), 64)
		amounts = append(amounts, v)
	}
	expected := expectedAmounts()
	exact := len(amounts) == len(expected)
	if exact {
		for i := range amounts {
			if math.Abs(amounts[i]-expected[i]) > 0.005 {
				exact = false
				break
			}
		}
	}
	if exact {
		parts := []string{}
		for _, a := range amounts {
			parts = append(parts, fmt.Sprint(a))
		}
		return true, fmt.Sprintf("EXACT — %d invoices, amounts %s = $%.2f", len(invoices), strings.Join(parts, " + "), expectedTotal())
	}
	return false, fmt.Sprintf("MISMATCH — amounts %v · expected %v", amounts, expected)
}

// parseCSVRows decodes the tracker export — header line then comma rows.
func parseCSVRows(csv string) ([]hoursRow, error) {
	lines := strings.Split(strings.TrimSpace(csv), "\n")
	rows := []hoursRow{}
	for i, line := range lines {
		if i == 0 || strings.TrimSpace(line) == "" {
			continue
		}
		parts := strings.Split(line, ",")
		if len(parts) != 4 {
			return nil, fmt.Errorf("csv row %d: %d fields, expected 4", i, len(parts))
		}
		rows = append(rows, hoursRow{Consultant: parts[0], Client: parts[1], Hours: parts[2], Rate: parts[3]})
	}
	return rows, nil
}

func hoursSeed() (string, error) {
	raw, err := json.Marshal(hours)
	return string(raw), err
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
