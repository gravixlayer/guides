// Deep research agents — Go port.
//
// Multi-hop investigation with a verified evidence chain — corpus, extraction,
// and synthesis all execute on sandbox compute.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed researcher.py
var researcherSource string

//go:embed corpus.json
var corpusJSON string

type researchResult struct {
	Temperature     string   `json:"temperature"`
	LoggingInterval string   `json:"logging_interval"`
	RevenueShare    string   `json:"revenue_share"`
	Chain           []string `json:"chain"`
	Hops            int      `json:"hops"`
}

var requiredDocs = []string{"doc-meridian", "doc-blueport", "doc-harrow", "doc-coldchain"}

const (
	expectedTemperature = "minus 18 celsius"
	expectedLogging     = "15 minutes"
	expectedRevenue     = "60 percent"
	expectedMinHops     = 4
)

func isCorrect(r researchResult) bool {
	if r.Temperature != expectedTemperature || r.LoggingInterval != expectedLogging || r.RevenueShare != expectedRevenue {
		return false
	}
	if r.Hops < expectedMinHops {
		return false
	}
	for _, doc := range requiredDocs {
		found := false
		for _, c := range r.Chain {
			if c == doc {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// runResearch executes the research loop inside the sandbox.
func runResearch(m machine) (researchResult, error) {
	if err := m.writeFile("/workspace/corpus.json", corpusJSON); err != nil {
		return researchResult{}, fmt.Errorf("write corpus: %w", err)
	}
	if err := m.writeFile("/workspace/researcher.py", researcherSource); err != nil {
		return researchResult{}, fmt.Errorf("write researcher: %w", err)
	}
	run, err := m.runCmd("python3", []string{"/workspace/researcher.py"}, 30)
	if err != nil {
		return researchResult{}, err
	}
	if !run.success {
		return researchResult{}, fmt.Errorf("researcher failed: %s", truncate(run.stderr, 200))
	}
	var result researchResult
	if err := json.Unmarshal([]byte(strings.TrimSpace(run.stdout)), &result); err != nil {
		return researchResult{}, fmt.Errorf("parse result: %w", err)
	}
	return result, nil
}

func renderReport(r researchResult, wallSeconds float64) string {
	verdict := "EXACT MATCH — every hop correct"
	if !isCorrect(r) {
		verdict = "MISMATCH"
	}
	return fmt.Sprintf(`deep research agents — multi-hop investigation, verified evidence chain
question: temperature constraint + logging requirement, three hops deep
evidence chain: %s
answer: %s · logging every %s · contract %s of revenue
correctness vs fixture truth: %s
wall-clock: %.1fs`,
		strings.Join(r.Chain, " → "), r.Temperature, r.LoggingInterval, r.RevenueShare, verdict, wallSeconds)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
