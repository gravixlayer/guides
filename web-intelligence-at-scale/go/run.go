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

	fmt.Println("one machine — the miniature web, four parallel crawl lanes…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.writeFile("/workspace/web.py", webSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write web: %v\n", err)
		return 1
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/web.py >/workspace/web.log 2>&1 &"}, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/site/%s", webPort, hosts[0])}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: web fixture never became ready\n")
		return 1
	}

	fmt.Printf("crawling %d sites across 4 lanes…\n", len(hosts))
	sites, err := crawlLanes(m, 4)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(sites, time.Since(started).Seconds()))
	correct, _, dominant := verdict(sites)
	if !correct || dominant != expectedDominant {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
