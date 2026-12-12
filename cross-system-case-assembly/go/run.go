// Executable entrypoint — thin shell over the tested library.
package main

import (
	"encoding/json"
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

	fmt.Println("one desktop machine — PolicyAdmin v6 and ClaimsDesk 3.1…")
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

	if _, err := sh(m, "mkdir -p /tmp/case && rm -f /tmp/case/export_a.json /tmp/case/export_b.json", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seedA, _ := systemASeed()
	seedB, _ := systemBSeed()
	for path, content := range map[string]string{
		"/tmp/case/system_a.json": seedA,
		"/tmp/case/system_b.json": seedB,
		"/tmp/case/system_a.py":   systemASource,
		"/tmp/case/system_b.py":   systemBSource,
	} {
		if err := m.writeFile(path, content); err != nil {
			fmt.Fprintf(os.Stderr, "error: write %s: %v\n", path, err)
			return 1
		}
	}
	launch := "cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_a.py > a.log 2>&1 & " +
		"cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_b.py > b.log 2>&1 & sleep 4; " +
		"rm -f /tmp/case/system_a.json /tmp/case/system_b.json; echo up"
	if _, err := sh(m, launch, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch systems: %v\n", err)
		return 1
	}

	// the proof shape: exports must not exist before the pixels invoke them
	before, err := sh(m, "ls /tmp/case/export_a.json /tmp/case/export_b.json 2>&1", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if !strings.Contains(before.stdout, "No such file") {
		fmt.Fprintf(os.Stderr, "error: exports existed before invocation — the proof shape is broken\n")
		return 1
	}

	anchorsARaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/case/anchors_a.json ] && break; sleep 0.5; done; cat /tmp/case/anchors_a.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors_a: %v\n", err)
		return 1
	}
	anchorsBRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/case/anchors_b.json ] && break; sleep 0.5; done; cat /tmp/case/anchors_b.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read anchors_b: %v\n", err)
		return 1
	}
	anchorsA, err := parseAnchors(anchorsARaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	anchorsB, err := parseAnchors(anchorsBRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Println("invoking PolicyAdmin export — pixel navigation…")
	if err := m.act(exportButtonActions(anchorsA["export_button"]), 400, 10000); err != nil {
		fmt.Fprintf(os.Stderr, "error: export a: %v\n", err)
		return 1
	}
	fmt.Println("invoking ClaimsDesk export — pixel navigation…")
	if err := m.act(exportButtonActions(anchorsB["export_button"]), 400, 10000); err != nil {
		fmt.Fprintf(os.Stderr, "error: export b: %v\n", err)
		return 1
	}
	time.Sleep(1 * time.Second)

	exportARaw, err := sh(m, "cat /tmp/case/export_a.json 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read export a: %v\n", err)
		return 1
	}
	exportBRaw, err := sh(m, "cat /tmp/case/export_b.json 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read export b: %v\n", err)
		return 1
	}
	exportA := strings.TrimSpace(exportARaw.stdout)
	exportB := strings.TrimSpace(exportBRaw.stdout)
	if exportA == "" || exportB == "" {
		fmt.Fprintf(os.Stderr, "error: menu navigation did not produce exports — a: %v, b: %v\n", exportA != "", exportB != "")
		return 1
	}
	facts := map[string]string{}
	if err := json.Unmarshal([]byte(exportA), &facts); err != nil {
		fmt.Fprintf(os.Stderr, "error: parse export a: %v\n", err)
		return 1
	}
	for k, v := range mustParse(exportB) {
		facts[k] = v
	}

	exact, detail := verifyAssembly(facts)
	fmt.Println()
	fmt.Println("cross-system case assembly — pixel-invoked exports, one exact case file")
	fmt.Println("systems: PolicyAdmin v6 (coverage) · ClaimsDesk 3.1 (loss) — never integrated")
	fmt.Println()
	fmt.Println(assembleCaseFile(facts))
	fmt.Println()
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func mustParse(raw string) map[string]string {
	out := map[string]string{}
	_ = json.Unmarshal([]byte(raw), &out)
	return out
}

func main() { os.Exit(runMain()) }
