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

	fmt.Println("one machine — publisher fixture, one real browser…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/publisher.py", publisherSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write publisher: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/publisher.py >/workspace/pub.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/article", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: publisher never became ready\n")
		return 1
	}

	// the control: a plain HTTP client must see only the clean shell —
	// ad content materializes exclusively in a real browser
	control, err := m.runCmd("curl", []string{"-s", fmt.Sprintf("http://127.0.0.1:%d/article", portalPort)}, 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: control: %v\n", err)
		return 1
	}
	shellClean := !strings.Contains(control.stdout, "adserving") && !strings.Contains(control.stdout, "ad-slot")
	if shellClean {
		fmt.Println("control (curl): clean shell served — evasion reproduced")
	} else {
		fmt.Println("control (curl): saw ad content — unexpected")
	}

	browserID, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: open browser: %v\n", err)
		return 1
	}
	defer m.browserClose(browserID)

	result, err := verifyPlacements(m, browserID)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(result, shellClean, time.Since(started).Seconds()))
	if !isCorrect(result, shellClean) {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
