// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"os"
	"time"
)

func runMain() int {
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	started := time.Now()

	fmt.Println("one sandboxed machine — the expense portal and the batch…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	token, err := startPortal(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("submitting %d itemized reports — multi-line forms, GL validation…\n", len(reports))
	browserID, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: open browser: %v\n", err)
		return 1
	}
	for _, report := range reports {
		accepted, err := enterReport(m, browserID, token, report)
		if err != nil {
			m.browserClose(browserID)
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			return 1
		}
		status := "accepted"
		if !accepted {
			status = "REJECTED"
		}
		fmt.Printf("  %s: %s (%d lines)\n", status, report.ReportID, len(report.Lines))
	}
	m.browserClose(browserID)

	ledger, err := readLedger(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	exact, detail := verifyLedger(ledger)
	fmt.Println()
	out := "expense report processing — itemized entry, GL validation, threshold routing\n"
	for _, r := range ledger {
		out += fmt.Sprintf("  %s: total $%.2f — %s\n", r.ReportID, r.Total, r.Routing)
	}
	out += "threshold: under $1,000 auto-approved · at or over goes to manager review\n"
	out += fmt.Sprintf("correctness: %s\n", detail)
	out += fmt.Sprintf("wall-clock: %.1fs", time.Since(started).Seconds())
	fmt.Println(out)
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
