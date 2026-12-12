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

	fmt.Println("preparing three carrier workers — one machine each, in parallel…")
	machines := make([]machine, len(carrierOrder))
	errs := make([]error, len(carrierOrder))
	var wg sync.WaitGroup
	for i := range carrierOrder {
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

	fmt.Println("submitting one application to three carriers — parallel…")
	quotes := map[string]int{}
	var mu sync.Mutex
	quoteErrs := make([]error, len(carrierOrder))
	for i, carrier := range carrierOrder {
		wg.Add(1)
		go func(i int, carrier string) {
			defer wg.Done()
			premium, err := quoteOneCarrier(machines[i], carrier)
			if err != nil {
				quoteErrs[i] = err
				return
			}
			mu.Lock()
			quotes[carrier] = premium
			mu.Unlock()
		}(i, carrier)
	}
	wg.Wait()
	for _, err := range quoteErrs {
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			return 1
		}
	}
	for _, c := range carrierOrder {
		fmt.Printf("  %s: $%d\n", c, quotes[c])
	}

	best := carrierOrder[0]
	for _, c := range carrierOrder {
		if quotes[c] < quotes[best] {
			best = c
		}
	}
	bestMachine := machines[0]
	for i, c := range carrierOrder {
		if c == best {
			bestMachine = machines[i]
		}
	}
	fmt.Printf("best quote: %s at $%d — binding waits on broker approval…\n", best, quotes[best])
	bound, err := runBinding(bestMachine, best)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Println()
	fmt.Println(renderReport(quotes, best, bound, time.Since(started).Seconds()))
	if !verdict(quotes, best, bound) {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
