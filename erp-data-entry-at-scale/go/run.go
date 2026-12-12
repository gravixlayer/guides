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

	fmt.Println("one desktop machine — the ERP console…")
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

	if _, err := sh(m, "mkdir -p /tmp/erp", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/erp/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/erp && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/erp/anchors.json ] && break; sleep 0.5; done; cat /tmp/erp/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("entering %d invoices — one server-side batch each…\n", len(invoices))
	entryStart := time.Now()
	for _, inv := range invoices {
		if err := m.act(entryActions(anchors, inv), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: enter %s: %v\n", inv.InvoiceNo, err)
			return 1
		}
		fmt.Printf("  entered: %s — %s\n", inv.InvoiceNo, inv.Vendor)
	}
	entrySeconds := time.Since(entryStart).Seconds()
	time.Sleep(1 * time.Second)

	regRaw, err := sh(m, "cat /tmp/erp/invoices.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read register: %v\n", err)
		return 1
	}
	rows, err := parseRegister(regRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	wall := time.Since(started).Seconds()
	report, exact := renderReport(rows, wall)
	fmt.Println()
	fmt.Println(report)
	fmt.Printf("throughput: %.1fs per invoice\n", entrySeconds/float64(len(invoices)))
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
