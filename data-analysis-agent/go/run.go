//go:build !test

package main

import (
	"encoding/json"
	"fmt"
	"os"
)

func main() {
	rows, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	sandbox, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	defer sandbox.kill()
	fmt.Printf("generating %s rows inside the machine…\n", comma(rows))
	r, err := analyze(sandbox, rows)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println()
	fmt.Println(renderLedger(r))
	excerpt, _ := json.Marshal(r.report)
	s := string(excerpt)
	if len(s) > 240 {
		s = s[:240]
	}
	fmt.Println("\nreport excerpt:", s)
}
