// Executable entrypoint — thin shell over the tested library.
package main

import (
	"fmt"
	"os"
	"sync"
	"time"
)

func runMain() int {
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	started := time.Now()

	fmt.Printf("%d concurrent coding-agent tasks — one sandbox each…\n", len(tasks))
	machines := make([]machine, len(tasks))
	errs := make([]error, len(tasks))
	var wg sync.WaitGroup
	for i := range tasks {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			m, err := create()
			if err == nil {
				machines[i] = m
			} else {
				errs[i] = err
			}
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
			return 1
		}
	}
	defer func() {
		for _, m := range machines {
			if m != nil {
				m.kill()
			}
		}
	}()

	results, err := runAll(machines)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(results, time.Since(started).Seconds()))
	if !verdict(results) {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
