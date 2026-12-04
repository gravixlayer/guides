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
	started := time.Now()

	gx, err := newClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	fmt.Println("starting the portal and the primary machine…")
	primary, err := createRuntime(gx, "browser-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	workers := []machine{}
	defer func() {
		primary.kill() //nolint:errcheck
		for _, w := range workers {
			w.kill() //nolint:errcheck
		}
	}()

	if err := startPortal(primary); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("signing in once — the only authentication event…")
	token, err := signInAndCaptureToken(primary)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	fmt.Printf("fanning out %d worker sessions — zero additional logins…\n", workerCount)
	workers, err = createRuntimes(gx, "browser-small", workerCount)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	portalHost := primary.ip()
	if portalHost == "" {
		portalHost = "127.0.0.1"
	}
	results, err := fanOut(workers, token, portalHost)
	fmt.Println()
	fmt.Println(renderReport(token, results, time.Since(started).Seconds()))
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	for _, r := range results {
		if r.user != "ops@example.com" {
			os.Exit(1)
		}
	}
}
