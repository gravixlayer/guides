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

	fmt.Println("one machine — admin console fixture, auditor session…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/console.py", consoleSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write console: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/console.py >/workspace/console.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: console never became ready\n")
		return 1
	}

	browserID, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	defer m.browserClose(browserID)

	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", func(v any) bool {
		b, _ := v.(bool)
		return b
	}, 10000, "login render"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.browserFill(browserID, "#user", "auditor@example.com"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.browserFill(browserID, "#password", "audit-pass"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { s, _ := v.(string); return s == "audit-pass" }, 5000, "fill settling"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	// settle the login redirect before any further navigation — navigating
	// away mid-POST aborts the sign-in and the session never establishes
	if err := pollEval(m, browserID, "document.querySelectorAll('tr.user-row').length",
		func(v any) bool { n, _ := v.(float64); return int(n) == 3 }, 10000, "login redirect landing"); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println("auditor signed in — capturing evidence surfaces…")

	pack, err := captureEvidence(m, browserID)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(pack, time.Since(started).Seconds()))
	if !verdict(pack) {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
