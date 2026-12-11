package main

import (
	"strconv"
	"strings"
	"testing"
)

func TestFixtureLedgersInternallyConsistent(t *testing.T) {
	// closing balance must equal opening plus net movement — arithmetic on the fixture itself
	for _, c := range clients {
		lines := strings.Split(strings.TrimSpace(c.ledger), "\n")[1:]
		var opening, movement, closing float64
		for i, line := range lines {
			parts := strings.Split(line, ",")
			amount, err := strconv.ParseFloat(parts[2], 64)
			if err != nil {
				t.Fatalf("%s row %d: bad amount: %v", c.id, i, err)
			}
			balance, err := strconv.ParseFloat(parts[3], 64)
			if err != nil {
				t.Fatalf("%s row %d: bad balance: %v", c.id, i, err)
			}
			if i == 0 {
				opening = amount
			} else {
				movement += amount
			}
			closing = balance
		}
		if diff := opening + movement - closing; diff > 0.005 || diff < -0.005 {
			t.Fatalf("%s ledger does not reconcile internally: %f", c.id, diff)
		}
	}
}

func TestFixtureMatchesDeclaredExpectations(t *testing.T) {
	for _, c := range clients {
		lines := strings.Split(strings.TrimSpace(c.ledger), "\n")[1:]
		var totalIn, totalOut float64
		for _, line := range lines {
			parts := strings.Split(line, ",")
			amount, _ := strconv.ParseFloat(parts[2], 64)
			if amount > 0 {
				totalIn += amount
			} else {
				totalOut -= amount
			}
		}
		if got := strconv.FormatFloat(totalIn, 'f', 2, 64); got != c.expected.TotalIn {
			t.Fatalf("%s total_in: fixture truth %s, declared %s", c.id, got, c.expected.TotalIn)
		}
		if got := strconv.FormatFloat(totalOut, 'f', 2, 64); got != c.expected.TotalOut {
			t.Fatalf("%s total_out: fixture truth %s, declared %s", c.id, got, c.expected.TotalOut)
		}
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	results := map[string]analysisResult{}
	for _, c := range clients {
		results[c.id] = c.expected
	}
	if !verdict(results) {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsCrossContamination(t *testing.T) {
	// client-a's totals appearing in client-b's machine is the failure isolation prevents
	results := map[string]analysisResult{}
	for _, c := range clients {
		results[c.id] = c.expected
	}
	results["client-b"] = clients[0].expected
	if verdict(results) {
		t.Fatal("cross-contamination must fail")
	}
}

func TestVerdictRejectsMissingClient(t *testing.T) {
	if verdict(map[string]analysisResult{}) {
		t.Fatal("empty results must fail")
	}
}

func TestAnalysisSourceEmbeds(t *testing.T) {
	if !strings.Contains(analysisSource, "total_in") {
		t.Fatal("analysis fixture must embed the reconciliation logic")
	}
}
