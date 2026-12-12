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

	fmt.Println("one desktop machine — the calculator under test…")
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

	if _, err := sh(m, "mkdir -p /tmp/aut", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/aut/calc.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write calc: %v\n", err)
		return 1
	}
	if _, err := sh(m, "cd /tmp/aut && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 calc.py > calc.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch calc: %v\n", err)
		return 1
	}

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/aut/anchors.json ] && break; sleep 0.5; done; cat /tmp/aut/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("executing %d intent-driven cases — one batch each…\n", len(testCases))
	for _, c := range testCases {
		actions, err := caseActions(anchors, c)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			return 1
		}
		if err := m.act(actions, 300, 15000); err != nil {
			fmt.Fprintf(os.Stderr, "error: case %s: %v\n", c.name, err)
			return 1
		}
		fmt.Printf("  executed: %s\n", c.name)
	}

	rawResults, err := sh(m, "cat /tmp/aut/results.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read results: %v\n", err)
		return 1
	}
	results, err := parseResults(rawResults.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Println()
	fmt.Println(renderReport(results, time.Since(started).Seconds()))
	if exact, _, _ := verifySuite(results); !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
