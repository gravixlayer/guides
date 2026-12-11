// Regulated data analysis — Go port.
//
// Per-client isolation, exact reconciliation — each client analyzed in its own
// machine, distinct totals prove no cross-contamination.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sync"
)

//go:embed analysis.py
var analysisSource string

type clientFixture struct {
	id       string
	ledger   string
	expected analysisResult
}

type analysisResult struct {
	Rows           int    `json:"rows"`
	TotalIn        string `json:"total_in"`
	TotalOut       string `json:"total_out"`
	ClosingBalance string `json:"closing_balance"`
	Reconciles     bool   `json:"reconciles"`
}

var clients = []clientFixture{
	{
		id: "client-a",
		ledger: `date,description,amount,balance
2026-11-01,opening,1000.00,1000.00
2026-11-03,wire-in,2500.00,3500.00
2026-11-05,vendor-payment,-800.00,2700.00
2026-11-12,wire-in,1200.00,3900.00
2026-11-20,payroll,-2100.00,1800.00
`,
		expected: analysisResult{Rows: 5, TotalIn: "4700.00", TotalOut: "2900.00", ClosingBalance: "1800.00", Reconciles: true},
	},
	{
		id: "client-b",
		ledger: `date,description,amount,balance
2026-11-01,opening,500.00,500.00
2026-11-02,deposit,750.00,1250.00
2026-11-09,rent,-400.00,850.00
2026-11-15,deposit,900.00,1750.00
2026-11-28,utilities,-150.00,1600.00
`,
		expected: analysisResult{Rows: 5, TotalIn: "2150.00", TotalOut: "550.00", ClosingBalance: "1600.00", Reconciles: true},
	},
}

// analyzeClient runs one client's analysis in that client's own machine — the
// only copy of the ledger that exists in the world of this run lives there.
func analyzeClient(m machine, client clientFixture) (analysisResult, error) {
	if err := m.writeFile("/workspace/analysis.py", analysisSource); err != nil {
		return analysisResult{}, fmt.Errorf("write analysis: %w", err)
	}
	if err := m.writeFile("/workspace/ledger.csv", client.ledger); err != nil {
		return analysisResult{}, fmt.Errorf("write ledger: %w", err)
	}
	run, err := m.runCmd("python3", []string{"/workspace/analysis.py", "/workspace/ledger.csv"}, 20)
	if err != nil {
		return analysisResult{}, err
	}
	if !run.success {
		return analysisResult{}, fmt.Errorf("analysis failed for %s: %s", client.id, truncate(run.stderr, 150))
	}
	var result analysisResult
	if err := json.Unmarshal([]byte(run.stdout), &result); err != nil {
		return analysisResult{}, fmt.Errorf("parse result: %w", err)
	}
	return result, nil
}

func verdict(results map[string]analysisResult) bool {
	for _, c := range clients {
		r, ok := results[c.id]
		if !ok || r != c.expected {
			return false
		}
	}
	return true
}

// runAll analyzes every client concurrently, one machine each — errors are
// collected, not fused into the results.
func runAll(machines []machine) (map[string]analysisResult, error) {
	results := map[string]analysisResult{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	errs := make([]error, len(machines))
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			r, err := analyzeClient(m, clients[i])
			if err != nil {
				errs[i] = err
				return
			}
			mu.Lock()
			results[clients[i].id] = r
			mu.Unlock()
		}(i, m)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return results, nil
}

func renderReport(results map[string]analysisResult, wallSeconds float64) string {
	out := "regulated data analysis — per-client isolation, exact reconciliation\n"
	for _, c := range clients {
		r := results[c.id]
		out += fmt.Sprintf("  %s: in $%s · out $%s · closing $%s · reconciles %v\n",
			c.id, r.TotalIn, r.TotalOut, r.ClosingBalance, r.Reconciles)
	}
	out += "isolation: each client analyzed in its own machine — distinct totals prove no cross-contamination\n"
	if verdict(results) {
		out += "correctness vs fixture truth: EXACT MATCH — both clients\n"
	} else {
		out += "correctness vs fixture truth: MISMATCH\n"
	}
	out += fmt.Sprintf("wall-clock: %.1fs", wallSeconds)
	return out
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
