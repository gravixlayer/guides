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

	fmt.Println("one desktop machine — the EHR ordering screen…")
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

	if _, err := sh(m, "mkdir -p /tmp/ehr && rm -f /tmp/ehr/orders.jsonl /tmp/ehr/refusals.jsonl", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seed, err := patientSeed()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/ehr/patient.json", seed); err != nil {
		fmt.Fprintf(os.Stderr, "error: write patient seed: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/ehr/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/ehr && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/ehr/anchors.json ] && break; sleep 0.5; done; cat /tmp/ehr/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("entering %d orders — the safety gate decides…\n", len(orders))
	for _, o := range orders {
		if err := m.act(entryActions(anchors, o), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: enter %s: %v\n", o.Medication, err)
			return 1
		}
		fmt.Printf("  entered: %s %smg %s\n", o.Medication, o.DoseMg, o.Frequency)
	}
	time.Sleep(1 * time.Second)

	ordersRaw, err := sh(m, "cat /tmp/ehr/orders.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read orders: %v\n", err)
		return 1
	}
	refusalsRaw, err := sh(m, "cat /tmp/ehr/refusals.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read refusals: %v\n", err)
		return 1
	}
	ordersRows, err := parseRegister(ordersRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	refusalsRows, err := parseRegister(refusalsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Println()
	fmt.Println(renderReport(ordersRows, refusalsRows, time.Since(started).Seconds()))
	if exact, _ := verify(ordersRows, refusalsRows); !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
