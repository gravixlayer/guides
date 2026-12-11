// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"net/url"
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

	fmt.Println("one machine — answer-engine fixture, one real browser…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/engine.py", engineSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write engine: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/engine.py >/workspace/engine.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/search?q=x", enginePort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: engine never became ready\n")
		return 1
	}

	// the control: a plain HTTP client must not see the answer — content is JS-gated
	shell, err := m.runCmd("curl", []string{"-s",
		fmt.Sprintf("http://127.0.0.1:%d/search?q=%s", enginePort, url.QueryEscape(queries[0]))}, 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: control: %v\n", err)
		return 1
	}
	shellHasAnswer := strings.Contains(shell.stdout, "frequently cited")
	if shellHasAnswer {
		fmt.Println("control (curl): sees the answer — fixture broken")
	} else {
		fmt.Println("control (curl): sees only the shell — content is JS-gated, as in production")
	}

	browserID, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: open browser: %v\n", err)
		return 1
	}
	defer m.browserClose(browserID)

	results := []queryResult{}
	fmt.Println("asking questions through the browser…")
	for _, query := range queries {
		r, err := askEngine(m, browserID, query)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			return 1
		}
		results = append(results, r)
		cited := "absent"
		if r.BrandCited {
			cited = "cited"
		}
		fmt.Printf("  %q — %d citations, brand %s\n", query, len(r.Citations), cited)
	}

	fmt.Println()
	fmt.Println(renderReport(results, shellHasAnswer, time.Since(started).Seconds()))
	correct, _, _, _ := verdict(results)
	if !correct || shellHasAnswer {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
