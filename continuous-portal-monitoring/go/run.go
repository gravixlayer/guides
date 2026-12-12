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

	fmt.Println("one machine — portal fixture, monitor session, control session…")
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
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)}, 60)
	if err != nil || !ready.success {
		fmt.Fprintf(os.Stderr, "error: portal never became ready\n")
		return 1
	}

	fmt.Println("signing in the monitor — once, for the whole watch…")
	monitorBrowser, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	defer m.browserClose(monitorBrowser)
	if err := signIn(m, monitorBrowser); err != nil {
		fmt.Fprintf(os.Stderr, "error: monitor sign-in: %v\n", err)
		return 1
	}

	fmt.Println("signing in the control — it goes idle immediately…")
	controlBrowser, err := m.browserOpen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := signIn(m, controlBrowser); err != nil {
		m.browserClose(controlBrowser)
		fmt.Fprintf(os.Stderr, "error: control sign-in: %v\n", err)
		return 1
	}
	controlCookie, err := captureSessionCookie(m, controlBrowser)
	// the control's browser dies here — the server-side session idles alone
	m.browserClose(controlBrowser)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}

	fmt.Printf("watching for %.0fs at %.0fs cadence — portal expires idle sessions at %ds…\n", watchS, pollS, idleExpiryS)
	// the control probe fires mid-watch, after the idle session passes expiry —
	// concurrent with the monitor, exactly the production shape
	type probeOutcome struct{ died bool }
	probeCh := make(chan probeOutcome, 1)
	go func() {
		time.Sleep(35 * time.Second)
		probeCh <- probeOutcome{died: controlIdleDeath(m, controlCookie)}
	}()
	result, err := watch(m, monitorBrowser, watchS)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	outcome := <-probeCh
	result.ControlDied = outcome.died

	fmt.Println()
	fmt.Println(renderReport(result, time.Since(started).Seconds()))
	correct, _, _ := verdict(result)
	if !correct {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
