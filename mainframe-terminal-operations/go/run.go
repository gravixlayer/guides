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

	fmt.Println("one desktop machine — the 3270 terminal…")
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

	if _, err := sh(m, "mkdir -p /tmp/mf", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seed, err := policiesSeed()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/mf/policies.json", seed); err != nil {
		fmt.Fprintf(os.Stderr, "error: write seed: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/mf/terminal.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write terminal: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/mf && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 terminal.py > t.log 2>&1 & sleep 4; rm -f /tmp/mf/policies.json; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch terminal: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/mf/anchors.json ] && break; sleep 0.5; done; cat /tmp/mf/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("entering %d policies — transaction-driven, positional, keyboard-only…\n", len(policies))
	for _, p := range policies {
		if err := m.act(policyEntryActions(anchors["screen"], p), 400, 20000); err != nil {
			fmt.Fprintf(os.Stderr, "error: enter %s: %v\n", p.PolicyNo, err)
			return 1
		}
		fmt.Printf("  committed: %s — %s\n", p.PolicyNo, p.Insured)
	}
	time.Sleep(800 * time.Millisecond)

	storeRaw, err := sh(m, "cat /tmp/mf/store.json 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read store: %v\n", err)
		return 1
	}
	s, err := parseStore(storeRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	exact, detail := verifyStore(s)
	fmt.Println()
	fmt.Println("mainframe terminal operations — the green screen is the only interface")
	fmt.Println("navigation: PENT transaction per policy · Tab field-to-field · Enter commits")
	fmt.Printf("batch: %d policies · expected total $%.2f\n", len(s.Entered), expectedTotal())
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
