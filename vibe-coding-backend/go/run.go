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
	fmt.Println("scaffolding the project into its machine…")
	env, err := createRuntime(gx, "base-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	defer env.kill() //nolint:errcheck

	scaffold, err := scaffoldAndRun(env)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("proving warm resume — pause, resume, still serving…")
	warm, err := proveWarmResume(env)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(scaffold, warm, time.Since(started).Seconds()))
	if !(scaffold.healthy && scaffold.servingHTML && warm.survivedPause) {
		os.Exit(1)
	}
}
