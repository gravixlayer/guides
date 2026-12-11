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

	fmt.Println("one machine — three admin consoles, parallel deprovisioning…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/consoles.py", consolesSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write consoles: %v\n", err)
		return 1
	}
	if err := m.writeFile("/workspace/probe.py", probeScript); err != nil {
		fmt.Fprintf(os.Stderr, "error: write probe: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/consoles.py >/workspace/consoles.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/teamchat/login", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: consoles never became ready\n")
		return 1
	}

	// baseline: the employee's login must WORK before deprovisioning —
	// otherwise the proof shape is broken
	before, err := probeAccess(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: baseline probe: %v\n", err)
		return 1
	}
	fmt.Printf("baseline: employee login granted everywhere: %v\n", before["teamchat"] && before["crmplus"] && before["legacyhr"])

	fmt.Println("deprovisioning across all three consoles — parallel…")
	endStates, err := deprovisionAll(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	after, err := probeAccess(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: post probe: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(endStates, before, after, time.Since(started).Seconds()))
	correct, _, _ := verdict(endStates, before, after)
	if !correct {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
