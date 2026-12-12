// ERP data entry at scale — Go port.
//
// Invoices through pixel interaction, batch-exact. Server-side act batches:
// a whole invoice's clicks and keystrokes in one round trip, timing immune
// to network jitter. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

//go:embed erp_app.py
var appSource string

type invoice struct {
	Vendor      string
	InvoiceNo   string
	InvoiceDate string
	Amount      string
	CostCenter  string
}

var invoices = []invoice{
	{Vendor: "MERIDIAN OFFICE SUPPLY", InvoiceNo: "MOS-2024-1100", InvoiceDate: "2024-10-03", Amount: "312.40", CostCenter: "CC-4100"},
	{Vendor: "BLUEPORT LOGISTICS", InvoiceNo: "BL-2024-1101", InvoiceDate: "2024-10-05", Amount: "1488.00", CostCenter: "CC-2200"},
	{Vendor: "HARROW INDUSTRIAL", InvoiceNo: "HI-2024-1102", InvoiceDate: "2024-10-07", Amount: "92.15", CostCenter: "CC-5300"},
	{Vendor: "MERIDIAN OFFICE SUPPLY", InvoiceNo: "MOS-2024-1103", InvoiceDate: "2024-10-09", Amount: "2240.00", CostCenter: "CC-4100"},
	{Vendor: "BLUEPORT LOGISTICS", InvoiceNo: "BL-2024-1104", InvoiceDate: "2024-10-11", Amount: "610.75", CostCenter: "CC-2200"},
	{Vendor: "HARROW INDUSTRIAL", InvoiceNo: "HI-2024-1105", InvoiceDate: "2024-10-14", Amount: "175.30", CostCenter: "CC-5300"},
	{Vendor: "MERIDIAN OFFICE SUPPLY", InvoiceNo: "MOS-2024-1106", InvoiceDate: "2024-10-16", Amount: "3450.00", CostCenter: "CC-4100"},
	{Vendor: "BLUEPORT LOGISTICS", InvoiceNo: "BL-2024-1107", InvoiceDate: "2024-10-18", Amount: "88.20", CostCenter: "CC-2200"},
	{Vendor: "HARROW INDUSTRIAL", InvoiceNo: "HI-2024-1108", InvoiceDate: "2024-10-21", Amount: "720.00", CostCenter: "CC-5300"},
	{Vendor: "MERIDIAN OFFICE SUPPLY", InvoiceNo: "MOS-2024-1109", InvoiceDate: "2024-10-23", Amount: "1195.50", CostCenter: "CC-4100"},
	{Vendor: "BLUEPORT LOGISTICS", InvoiceNo: "BL-2024-1110", InvoiceDate: "2024-10-25", Amount: "410.00", CostCenter: "CC-2200"},
	{Vendor: "HARROW INDUSTRIAL", InvoiceNo: "HI-2024-1111", InvoiceDate: "2024-10-28", Amount: "266.80", CostCenter: "CC-5300"},
}

var fields = []string{"vendor", "invoice_no", "invoice_date", "amount", "cost_center"}

// machine is the testable boundary — implemented in sdk.go, faked in tests.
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

func (i invoice) field(name string) string {
	switch name {
	case "vendor":
		return i.Vendor
	case "invoice_no":
		return i.InvoiceNo
	case "invoice_date":
		return i.InvoiceDate
	case "amount":
		return i.Amount
	case "cost_center":
		return i.CostCenter
	}
	return ""
}

// entryActions builds one invoice entry batch — five fields then save,
// server-side. The batch is the latency story: one round trip per invoice.
func entryActions(anchors map[string][2]float64, inv invoice) []map[string]any {
	actions := []map[string]any{}
	for _, field := range fields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": inv.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["post"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 250},
	)
	return actions
}

func expectedTotal() float64 {
	total := 0.0
	for _, i := range invoices {
		v, _ := strconv.ParseFloat(i.Amount, 64)
		total += v
	}
	return math.Round(total*100) / 100
}

// verifyRegister — the batch register is the verdict: count, amounts, total, exact.
func verifyRegister(rows []map[string]any) (bool, string) {
	if len(rows) != len(invoices) {
		return false, fmt.Sprintf("MISMATCH — %d/%d rows in register", len(rows), len(invoices))
	}
	truth := map[string]invoice{}
	for _, i := range invoices {
		truth[i.InvoiceNo] = i
	}
	for _, row := range rows {
		no, _ := row["invoice_no"].(string)
		t, ok := truth[no]
		if !ok {
			return false, fmt.Sprintf("MISMATCH — unexpected invoice %s", no)
		}
		for _, key := range []string{"vendor", "invoice_date", "cost_center"} {
			got := fmt.Sprint(row[key])
			want := t.field(key)
			if got != want {
				return false, fmt.Sprintf("MISMATCH — %s %s: %s vs %s", no, key, got, want)
			}
		}
		got, _ := strconv.ParseFloat(fmt.Sprint(row["amount"]), 64)
		want, _ := strconv.ParseFloat(t.Amount, 64)
		if math.Abs(got-want) > 0.005 {
			return false, fmt.Sprintf("MISMATCH — %s amount: %v vs %s", no, row["amount"], t.Amount)
		}
	}
	total := 0.0
	for _, row := range rows {
		v, _ := strconv.ParseFloat(fmt.Sprint(row["amount"]), 64)
		total += v
	}
	total = math.Round(total*100) / 100
	if math.Abs(total-expectedTotal()) > 0.005 {
		return false, fmt.Sprintf("MISMATCH — total %.2f vs %.2f", total, expectedTotal())
	}
	return true, fmt.Sprintf("EXACT — %d/%d invoices, total $%.2f in the batch register", len(rows), len(invoices), total)
}

func renderReport(rows []map[string]any, wallSeconds float64) (string, bool) {
	exact, detail := verifyRegister(rows)
	out := "erp data entry at scale — server-side act batches, honest throughput\n"
	out += fmt.Sprintf("correctness: %s\n", detail)
	out += fmt.Sprintf("wall-clock: %.1fs for %d invoices", wallSeconds, len(invoices))
	return out, exact
}

// parseAnchors decodes the fixture-published anchor coordinates.
func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

// parseRegister decodes newline-delimited JSON rows.
func parseRegister(raw string) ([]map[string]any, error) {
	rows := []map[string]any{}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			return nil, fmt.Errorf("parse register row: %w", err)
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
