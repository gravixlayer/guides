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

	fmt.Println("one machine — three carrier portals, parallel lanes…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/portal.py", portalSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write portal: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/fastline/track", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: portal fixture never became ready\n")
		return 1
	}

	fmt.Println("tracking six shipments across three carriers — parallel lanes…")
	results, err := runLanes(m)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(results, time.Since(started).Seconds()))
	correct, _ := verdict(results)
	if !correct {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
