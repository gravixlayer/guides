// Vendor invoice collection — Go port.
//
// Every invoice, every portal, exact totals — real PDF downloads, byte-verified.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"fmt"
	"strings"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 19000

// the PDF extractor — invoice id and total pulled from the raw bytes,
// proving the download carries the right document, not just any file
const extractorSource = `import sys, re
data = open(sys.argv[1], 'rb').read().decode('latin-1')
inv = re.search(r'INVOICE (INV-[A-Z]+-\d+)', data)
tot = re.search(r'TOTAL: \$(\d+\.\d+)', data)
print('%s|%s' % (inv.group(1) if inv else 'NOINV', tot.group(1) if tot else 'NOTOT'))
`

type vendor struct {
	id       string
	password string
	invoices [][2]string // invoice id, expected total as string
}

var vendors = []vendor{
	{id: "paperworks", password: "ap-pass-1", invoices: [][2]string{{"INV-PW-1041", "312.40"}, {"INV-PW-1042", "88.15"}}},
	{id: "fleetpro", password: "ap-pass-2", invoices: [][2]string{{"INV-FP-2210", "1450.00"}}},
	{id: "officenow", password: "ap-pass-3", invoices: [][2]string{{"INV-ON-556", "204.99"}, {"INV-ON-557", "67.50"}, {"INV-ON-558", "120.00"}}},
}

const (
	expectedInvoiceCount = 6
	expectedTotal        = 2243.04
)

type collectedInvoice struct {
	Vendor    string
	InvoiceID string
	Total     float64
	Bytes     int64
}

// collectVendor signs into one vendor portal, walks billing, downloads every
// invoice PDF — each verified to carry its own invoice id in the bytes.
func collectVendor(m machine, v vendor) ([]collectedInvoice, error) {
	browserID, err := m.browserOpen()
	if err != nil {
		return nil, err
	}
	defer m.browserClose(browserID)

	base := fmt.Sprintf("http://127.0.0.1:%d/%s", portalPort, v.id)
	if err := m.browserNavigate(browserID, base+"/login"); err != nil {
		return nil, err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", isTrue, 10000, "login render"); err != nil {
		return nil, err
	}
	if err := m.browserFill(browserID, "#user", "ap@example.com"); err != nil {
		return nil, err
	}
	if err := m.browserFill(browserID, "#password", v.password); err != nil {
		return nil, err
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(x any) bool { s, _ := x.(string); return s == v.password }, 5000, "fill settling"); err != nil {
		return nil, err
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		return nil, err
	}
	if err := pollEval(m, browserID, "document.querySelectorAll('a.inv').length",
		func(x any) bool {
			n, _ := x.(float64)
			return int(n) == len(v.invoices)
		}, 10000, "billing history render"); err != nil {
		return nil, err
	}

	if err := m.writeFile("/workspace/extract.py", extractorSource); err != nil {
		return nil, err
	}
	collected := []collectedInvoice{}
	for _, inv := range v.invoices {
		invID := inv[0]
		if err := m.browserNavigate(browserID, fmt.Sprintf("%s/invoice/%s", base, invID)); err != nil {
			return nil, err
		}
		if err := pollEval(m, browserID, "!!document.getElementById('download')", isTrue, 10000, "invoice page"); err != nil {
			return nil, err
		}
		// the proven download pattern: click first, then await the named download
		if err := m.browserClick(browserID, "#download"); err != nil {
			return nil, err
		}
		entries, err := m.browserDownloads(browserID, invID+".pdf", 30000)
		if err != nil {
			return nil, err
		}
		if len(entries) == 0 {
			return nil, fmt.Errorf("no download captured for %s", invID)
		}
		entry := entries[len(entries)-1]
		for _, e := range entries {
			if strings.Contains(e.Filename, invID) {
				entry = e
				break
			}
		}
		if entry.Path == "" {
			return nil, fmt.Errorf("download entry for %s carries no path", invID)
		}
		extracted, err := m.runCmd("python3", []string{"/workspace/extract.py", entry.Path}, 15)
		if err != nil {
			return nil, err
		}
		parts := strings.Split(strings.TrimSpace(extracted.stdout), "|")
		foundInv := parts[0]
		if foundInv != invID {
			return nil, fmt.Errorf("download integrity: expected %s but PDF carries %s — wrong file", invID, foundInv)
		}
		var total float64
		if len(parts) > 1 {
			fmt.Sscanf(parts[1], "%f", &total)
		}
		collected = append(collected, collectedInvoice{
			Vendor: v.id, InvoiceID: invID, Total: total, Bytes: entry.Bytes,
		})
	}
	return collected, nil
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

func verdict(collected []collectedInvoice) (bool, float64) {
	if len(collected) != expectedInvoiceCount {
		return false, 0
	}
	var total float64
	for _, c := range collected {
		total += c.Total
	}
	diff := total - expectedTotal
	if diff < 0 {
		diff = -diff
	}
	return diff < 0.005, total
}

func renderReport(collected []collectedInvoice, wallSeconds float64) string {
	correct, total := verdict(collected)
	out := "vendor invoice collection — every invoice, every portal, exact totals\n"
	out += fmt.Sprintf("invoices collected: %d — all as real PDF downloads\n", len(collected))
	for _, c := range collected {
		out += fmt.Sprintf("  %s: $%.2f (%d bytes)\n", c.InvoiceID, c.Total, c.Bytes)
	}
	out += fmt.Sprintf("month-end total: $%.2f — expected $%.2f\n", total, expectedTotal)
	if correct {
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
