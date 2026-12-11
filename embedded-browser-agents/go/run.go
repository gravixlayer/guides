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

	fmt.Printf("spinning up %d embedded agent sessions — one machine per user…\n", len(users))
	machines := make([]machine, len(users))
	errs := make([]error, len(users))
	var wg sync.WaitGroup
	for i := range users {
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
