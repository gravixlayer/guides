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

	fmt.Println("one desktop machine — RecordsKeeper 2, destructive work ahead…")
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

	if _, err := sh(m, "mkdir -p /tmp/rk", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seed, err := seedJSON()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/rk/records.json", seed); err != nil {
		fmt.Fprintf(os.Stderr, "error: write seed: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/rk/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	// the seed is deleted after launch — the app holds records in memory,
	// so later file tampering cannot explain what survives
	if _, err := sh(m, "cd /tmp/rk && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; rm -f /tmp/rk/records.json; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	recs := records()
	plan := planDeletions(recs)
	fmt.Println()
	fmt.Println(renderSimulation(plan, recs))
	fmt.Println()

	anchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/rk/anchors.json ] && break; sleep 0.5; done; cat /tmp/rk/anchors.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors: %v\n", err)
		return 1
	}
	anchors, err := parseAnchors(anchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Println("executing approved deletions — one server-side batch…")
	if err := m.act(deletionActions(plan.approved, anchors), 400, 15000); err != nil {
		fmt.Fprintf(os.Stderr, "error: deletions: %v\n", err)
		return 1
	}
	time.Sleep(800 * time.Millisecond)

	storeRaw, err := sh(m, "cat /tmp/rk/store.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read store: %v\n", err)
		return 1
	}
	store, err := parseStore(storeRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	exact, detail := verifyStore(store)
	fmt.Println()
	fmt.Println("safe computer-use operations — destructive work gated by policy")
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact || !strings.Contains(detail, "EXACT") {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
