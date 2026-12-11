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

	fmt.Println("one machine — three vendor portal fixtures, one browser…")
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
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/paperworks/login", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: portal fixture never became ready\n")
		return 1
	}

	collected := []collectedInvoice{}
	fmt.Println("collecting month-end invoices across vendors…")
	for _, v := range vendors {
		batch, err := collectVendor(m, v)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			return 1
		}
		collected = append(collected, batch...)
		fmt.Printf("  %s: %d invoices\n", v.id, len(batch))
	}

	fmt.Println()
	fmt.Println(renderReport(collected, time.Since(started).Seconds()))
	correct, _ := verdict(collected)
	if !correct {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
