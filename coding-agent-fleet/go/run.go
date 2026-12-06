//go:build !test

package main

import (
	"fmt"
	"os"
)

func main() {
	tickets, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	client, err := realFleetClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("sequential baseline: %d tickets, one machine at a time…\n", tickets)
	seq, err := runSequential(client.create, tickets)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("fleet run: %d tickets across a forked fleet, install paid once…\n", tickets)
	fleet, err := runFleet(client, tickets)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(seq, fleet))
	for _, r := range append(seq, fleet...) {
		if !r.testsPassed {
			os.Exit(1)
		}
	}
}
