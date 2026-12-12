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

	fmt.Println("one desktop machine — the legacy claims system…")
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

	if _, err := sh(m, "mkdir -p /tmp/legacydb && rm -f /tmp/legacydb/records.jsonl", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/legacydb/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/legacydb && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/legacydb/anchors.json ] && break; sleep 0.5; done; cat /tmp/legacydb/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("entering %d claims — pixel interaction only…\n", len(claims))
	for _, c := range claims {
		if err := m.act(entryActions(anchors, c), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: enter %s: %v\n", c.ID, err)
			return 1
		}
		fmt.Printf("  entered: %s — %s\n", c.ID, c.Provider)
	}
	time.Sleep(1 * time.Second)

	regRaw, err := sh(m, "cat /tmp/legacydb/records.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read records: %v\n", err)
		return 1
	}
	rows, err := parseRegister(regRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	exact, detail := verify(rows)
	fmt.Println()
	fmt.Println("no-api platform data entry — pixel interaction, backend truth")
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
