// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"os"
	"time"
)

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}

	fmt.Println("cold-creating the customer environment…")
	createStart := time.Now()
	gx, err := newClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	env, err := createRuntime(gx, "base-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	coldCreateMs := time.Since(createStart).Milliseconds()
	defer env.kill() //nolint:errcheck

	fmt.Println("preparing once — project, dependencies, state…")
	m, err := measureWarmth(env)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(coldCreateMs, m))
	if !m.stateSurvived {
		os.Exit(1)
	}
}
