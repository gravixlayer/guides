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
	episodes, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	started := time.Now()

	gx, err := newClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	base, err := createRuntime(gx, "base-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	machines := []machine{base}
	defer func() {
		for _, m := range machines {
			m.kill() //nolint:errcheck
		}
	}()

	if episodes > 1 {
		children, err := forkConnected(gx, base.id(), episodes-1)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			os.Exit(1)
		}
		machines = append(machines, children...)
	}
	if len(machines) < episodes {
		// extra machines idle — fine; fewer machines than episodes would need rounds
		episodes = len(machines)
	}

	fmt.Printf("rolling out %d episodes across %d fork-identical environments…\n", episodes, len(machines))
	graderRt, err := createRuntime(gx, "base-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	defer graderRt.kill() //nolint:errcheck

	fmt.Println("grading in isolation…")
	rewards, err := runEpisodes(machines, graderRt)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(rewards, len(machines), time.Since(started).Seconds()))
	if len(rewards) != episodes {
		os.Exit(1)
	}
}
