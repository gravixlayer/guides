//go:build !test

package main

import (
	"fmt"
	"os"
)

func main() {
	tasks, lanes, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fork, err := realFork()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	suite := taskSuite(tasks)
	fmt.Printf("preparing base machine: harness + %d tasks baked once…\n", len(suite))
	base, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	defer killQuietly(base)
	if err := prepareBase(base); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("forking base into %d identical lanes and sweeping…\n", lanes)
	r, err := runSweep(fork, base, suite, lanes)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderReport(r, float64(len(suite))*2.0, len(suite)))
	if len(r.scores) != len(suite) {
		os.Exit(1)
	}
}
