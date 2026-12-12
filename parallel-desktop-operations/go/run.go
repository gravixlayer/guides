// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
)

func runMain() int {
	client, err := realClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	started := time.Now()

	fmt.Println("parent machine — preparing the workflow exactly once…")
	coldStart := time.Now()
	parentID, err := client.create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create parent: %v\n", err)
		return 1
	}
	defer client.kill(parentID)
	childIDs := []string{}
	defer func() {
		for _, cid := range childIDs {
			client.kill(cid)
		}
	}()

	if err := client.enableDisplay(parentID); err != nil {
		fmt.Fprintf(os.Stderr, "error: enable display: %v\n", err)
		return 1
	}
	time.Sleep(8 * time.Second)

	if _, err := shOn(client, parentID, "mkdir -p /tmp/forkdemo", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := client.writeFile(parentID, "/tmp/forkdemo/app.py", appSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write app: %v\n", err)
		return 1
	}
	if _, err := shOn(client, parentID, "cd /tmp/forkdemo && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch app: %v\n", err)
		return 1
	}

	parentAnchorsRaw, err := shOn(client, parentID, "for i in $(seq 1 24); do [ -s /tmp/forkdemo/anchors.json ] && break; sleep 0.5; done; cat /tmp/forkdemo/anchors.json", 15)
	if err != nil || parentAnchorsRaw.stdout == "" {
		fmt.Fprintf(os.Stderr, "error: parent preparation incomplete — no anchors\n")
		return 1
	}
	anchors, err := parseAnchors(parentAnchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	// CONTROL: one order in the parent — same workload, never forked.
	control := order{OrderID: "ORD-CTRL", Customer: "Control Co", SKU: "SKU-C", Quantity: "1"}
	if err := client.act(parentID, orderEntryActions(anchors, control), 400, 20000); err != nil {
		fmt.Fprintf(os.Stderr, "error: control entry: %v\n", err)
		return 1
	}
	time.Sleep(600 * time.Millisecond)
	ctrl, err := shOn(client, parentID, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read control: %v\n", err)
		return 1
	}
	fmt.Printf("  control: parent entry landed %d record(s)\n", countLines(ctrl.stdout))
	if _, err := shOn(client, parentID, "rm -f /tmp/forkdemo/entries.jsonl", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	coldSeconds := time.Since(coldStart).Seconds()
	fmt.Printf("prepared in %.1fs — app running, anchors discovered\n", coldSeconds)

	fmt.Println("forking mid-workflow ×3…")
	forkStart := time.Now()
	childIDs, err = client.fork(parentID, 3)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: fork: %v\n", err)
		return 1
	}
	if len(childIDs) != 3 {
		fmt.Fprintf(os.Stderr, "error: fork produced %d/3 children\n", len(childIDs))
		return 1
	}

	type forkResult struct {
		entries     []order
		forkSeconds float64
	}
	results := make([]*forkResult, 3)
	var wg sync.WaitGroup
	for i, childID := range childIDs {
		wg.Add(1)
		go func(i int, childID string) {
			defer wg.Done()
			marker, _ := shOn(client, childID, "cat /tmp/forkdemo/app_was_running 2>/dev/null", 15)
			anchorsRaw, _ := shOn(client, childID, "for i in $(seq 1 24); do [ -s /tmp/forkdemo/anchors.json ] && break; sleep 0.5; done; cat /tmp/forkdemo/anchors.json 2>/dev/null", 15)
			if marker.stdout == "" || anchorsRaw.stdout == "" {
				fmt.Fprintf(os.Stderr, "  fork %d: inheritance broken\n", i)
				return
			}
			readyAt := time.Now()
			// geometry is machine-local — the forked app republishes continuously;
			// read fresh anchors after relayout
			time.Sleep(1500 * time.Millisecond)
			fresh, _ := shOn(client, childID, "for i in $(seq 1 24); do [ -s /tmp/forkdemo/anchors.json ] && break; sleep 0.5; done; cat /tmp/forkdemo/anchors.json 2>/dev/null", 15)
			anchorSrc := anchorsRaw.stdout
			if fresh.stdout != "" {
				anchorSrc = fresh.stdout
			}
			forkAnchors, err := parseAnchors(anchorSrc)
			if err != nil {
				fmt.Fprintf(os.Stderr, "  fork %d: anchors: %v\n", i, err)
				return
			}
			// window activation — the forked window is present but unfocused;
			// click-to-focus would consume the first click
			wins, err := client.windows(childID)
			if err == nil {
				for _, w := range wins {
					if strings.Contains(w.title, "OrderEntry") {
						_ = client.windowOp(childID, w.id, "focus")
						_ = client.windowOp(childID, w.id, "raise")
						break
					}
				}
			}
			time.Sleep(400 * time.Millisecond)
			for _, o := range slices()[i] {
				if err := client.act(childID, orderEntryActions(forkAnchors, o), 1200, 30000); err != nil {
					fmt.Printf("  fork %d: act error on %s: %v\n", i, o.OrderID, err)
				}
				sofar, _ := shOn(client, childID, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null", 15)
				fmt.Printf("  fork %d: after %s — store has %d entries\n", i, o.OrderID, countLines(sofar.stdout))
			}
			forkSeconds := readyAt.Sub(forkStart).Seconds()
			log, _ := shOn(client, childID, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null", 15)
			entries, err := parseEntries(log.stdout)
			if err != nil {
				fmt.Fprintf(os.Stderr, "  fork %d: parse entries: %v\n", i, err)
				return
			}
			fmt.Printf("  fork %d: inheritance verified, %d/3 orders entered, fork-to-ready %.1fs\n", i, len(entries), forkSeconds)
			results[i] = &forkResult{entries: entries, forkSeconds: forkSeconds}
		}(i, childID)
	}
	wg.Wait()

	for _, r := range results {
		if r == nil {
			fmt.Fprintf(os.Stderr, "error: at least one fork worker failed before producing results\n")
			return 1
		}
	}
	stores := [][]order{}
	forkSeconds := 0.0
	for _, r := range results {
		stores = append(stores, r.entries)
		if r.forkSeconds > forkSeconds {
			forkSeconds = r.forkSeconds
		}
	}

	exact, detail := verifyUnion(stores)
	fmt.Println()
	fmt.Println("parallel desktop operations — prepare once, fork mid-workflow, fan out")
	fmt.Printf("fork-to-ready: %.1fs · cold-start equivalent: %.1fs\n", forkSeconds, coldSeconds)
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
