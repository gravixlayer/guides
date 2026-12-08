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

	fmt.Println("phase 1 — sign in once, export the durable auth state…")
	primary, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	var state map[string]any
	func() {
		defer primary.kill() // the sign-in machine dies here — the state must survive
		state, err = signInAndExport(primary)
	}()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: phase 1: %v\n", err)
		return 1
	}
	cookies, _ := state["cookies"].([]any)
	fmt.Printf("  signed in; portable auth state exported (%d cookies)\n", len(cookies))
	fmt.Println("  sign-in machine destroyed — the auth state must survive without it")

	fmt.Println("phase 2 — fresh machine, imported auth state, reconcile with zero logins…")
	worker, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer worker.kill()
	rec, err := reconcile(worker, state)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: phase 2: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(rec, time.Since(started).Seconds()))
	correct := equalStrings(rec.finalized, expectedFinalized) &&
		rec.paidTotal > expectedPaidTotal-0.005 && rec.paidTotal < expectedPaidTotal+0.005 &&
		len(rec.eobFiles) == len(expectedFinalized)
	if !correct {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
