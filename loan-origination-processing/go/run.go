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

	fmt.Println("one desktop machine — the loan origination system…")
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

	if _, err := sh(m, "mkdir -p /tmp/los", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/los/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/los && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/los/anchors.json ] && break; sleep 0.5; done; cat /tmp/los/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("entering %d applications — one server-side batch each…\n", len(data))
	for _, a := range data {
		if err := m.act(entryActions(anchors, a), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: prepare %s: %v\n", a.ApplicationID, err)
			return 1
		}
		fmt.Printf("  entered: %s\n", a.ApplicationID)
	}
	time.Sleep(1 * time.Second)

	regRaw, err := sh(m, "cat /tmp/los/pipeline.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read register: %v\n", err)
		return 1
	}
	rows, err := parseRegister(regRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Println()
	fmt.Println(renderReport(rows, time.Since(started).Seconds()))
	if exact, _ := verify(rows); !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
