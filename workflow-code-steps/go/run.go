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
	createMachine := func() (machine, error) {
		return createRuntime(gx, "base-small")
	}
	forkMachine := func(base machine, count int) ([]machine, error) {
		return forkRuntimes(gx, base.id(), count)
	}

	fmt.Println("running the pipeline — linear head, then forked parallel branches…")
	results, err := runPipeline(createMachine, forkMachine)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(results, time.Since(started).Seconds()))
	final := results[len(results)-1].stateOut
	if final["published_orders"] != float64(3) {
		os.Exit(1)
	}
}
