//go:build !test

package main

import (
	"fmt"
	"os"
	"sync"
	"time"
)

func main() {
	rows, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	gx, err := newClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	started := time.Now()
	base, err := createRuntime(gx, "base-small")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	lanes := []machine{base}
	defer func() {
		for _, l := range lanes {
			l.kill() //nolint:errcheck
		}
	}()
	fmt.Printf("generating %s rows inside one machine — once…\n", comma(rows))
	rowCount, datasetBytes, err := prepareDataset(base, rows)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("forking analysis lanes — byte-identical dataset copies…")
	dimensions := []string{"region", "month", "region+month"}
	children, err := forkRuntimes(gx, base.id(), len(dimensions)-1)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	lanes = append(lanes, children...)

	reports := make([]laneReport, len(dimensions))
	var wg sync.WaitGroup
	for i, lane := range lanes {
		wg.Add(1)
		go func(i int, lane machine) {
			defer wg.Done()
			reports[i] = laneAnalysis(lane, dimensions[i])
		}(i, lane)
	}
	wg.Wait()
	for _, r := range reports {
		if r.err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", r.err)
			os.Exit(1)
		}
	}
	fmt.Println()
	fmt.Println(renderLaneLedger(rowCount, datasetBytes, reports, time.Since(started).Seconds()))
	hashes := map[string]bool{}
	for _, r := range reports {
		hashes[r.DatasetSha256] = true
	}
	if len(hashes) != 1 {
		os.Exit(1)
	}
}
