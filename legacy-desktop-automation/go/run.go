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
	fmt.Println("creating the desktop machine…")
	machine, err := createRuntime(gx, "desktop-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	defer machine.kill() //nolint:errcheck

	display := newDisplay(gx)
	fmt.Println("enabling the display and proving physical input injection…")
	proof, err := proveInputInjection(display, machine)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("capturing visual evidence…")
	visual, err := captureVisualEvidence(display, machine)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(proof, visual, time.Since(started).Seconds()))
	if !proof.matches || !visual.differs {
		os.Exit(1)
	}
}
