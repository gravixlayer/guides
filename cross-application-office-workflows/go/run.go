// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"os"
	"strings"
	"time"
)

func runMain() int {
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	started := time.Now()

	fmt.Println("one desktop machine — the time tracker and the invoice writer…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.enableDisplay(); err != nil {
		fmt.Fprintf(os.Stderr, "error: enable display: %v\n", err)
		return 1
	}
	time.Sleep(8 * time.Second)

	if _, err := sh(m, "mkdir -p /tmp/of && rm -f /tmp/of/hours_export.csv /tmp/of/invoices.jsonl", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seed, err := hoursSeed()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	for path, content := range map[string]string{
		"/tmp/of/hours.json":  seed,
		"/tmp/of/tracker.py":  trackerSource,
		"/tmp/of/invoicer.py": invoicerSource,
	} {
		if err := m.writeFile(path, content); err != nil {
			fmt.Fprintf(os.Stderr, "error: write %s: %v\n", path, err)
			return 1
		}
	}
	launch := "cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 tracker.py > t.log 2>&1 & " +
		"cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 invoicer.py > i.log 2>&1 & sleep 4; " +
		"rm -f /tmp/of/hours.json; echo up"
	if _, err := sh(m, launch, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch apps: %v\n", err)
		return 1
	}

	// the proof shape: the export must not exist before the pixels invoke it
	before, err := sh(m, "ls /tmp/of/hours_export.csv 2>&1", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if !strings.Contains(before.stdout, "No such file") {
		fmt.Fprintf(os.Stderr, "error: export existed before invocation — proof shape broken\n")
		return 1
	}

	fmt.Println("invoking the tracker export — pixels only…")
	trackerAnchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/of/anchors_tracker.json ] && break; sleep 0.5; done; cat /tmp/of/anchors_tracker.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read tracker anchors: %v\n", err)
		return 1
	}
	trackerAnchors, err := parseAnchors(trackerAnchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.act(exportButtonActions(trackerAnchors["export_button"]), 400, 10000); err != nil {
		fmt.Fprintf(os.Stderr, "error: export click: %v\n", err)
		return 1
	}
	time.Sleep(800 * time.Millisecond)

	csvRaw, err := sh(m, "cat /tmp/of/hours_export.csv 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read export: %v\n", err)
		return 1
	}
	csv := strings.TrimSpace(csvRaw.stdout)
	if csv == "" {
		fmt.Fprintf(os.Stderr, "error: the pixel click did not produce the export\n")
		return 1
	}
	rows, err := parseCSVRows(csv)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Printf("  exported %d rows — entering invoices…\n", len(rows))

	invoicerAnchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/of/anchors_invoicer.json ] && break; sleep 0.5; done; cat /tmp/of/anchors_invoicer.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read invoicer anchors: %v\n", err)
		return 1
	}
	invoicerAnchors, err := parseAnchors(invoicerAnchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	for _, row := range rows {
		if err := m.act(invoiceEntryActions(invoicerAnchors, row), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: enter invoice: %v\n", err)
			return 1
		}
		fmt.Printf("  entered: %s · %s · %sh\n", row.Consultant, row.Client, row.Hours)
	}
	time.Sleep(1 * time.Second)

	logRaw, err := sh(m, "cat /tmp/of/invoices.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read invoices: %v\n", err)
		return 1
	}
	invoices, err := parseRegister(logRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	exact, detail := verifyInvoices(invoices)
	fmt.Println()
	fmt.Println("cross-application office workflows — hours out of the tracker, invoices in the writer")
	fmt.Printf("grand total: $%.2f across %d invoices\n", expectedTotal(), len(invoices))
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
