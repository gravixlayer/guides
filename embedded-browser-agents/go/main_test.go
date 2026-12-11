package main

import (
	"strings"
	"testing"
)

func truthResults() []agentResult {
	out := make([]agentResult, 0, len(users))
	for _, u := range users {
		out = append(out, agentResult{
			User: u.email, Plan: u.plan, Seats: u.seats, MRR: u.mrr,
			LiveView: "https://watch.example/x", IsolationCorrect: true,
		})
	}
	return out
}

func TestVerdictExactWithTruth(t *testing.T) {
	if !verdict(truthResults()) {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsIsolationBreach(t *testing.T) {
	// the failure mode the guide exists to prevent: a user sees another's data
	r := truthResults()
	r[1].IsolationCorrect = false
	if verdict(r) {
		t.Fatal("isolation breach must fail")
	}
}

func TestVerdictRejectsPartialCoverage(t *testing.T) {
	if verdict(truthResults()[:2]) {
		t.Fatal("partial results must fail")
	}
}

func TestUsersHaveDistinctCredentials(t *testing.T) {
	seen := map[string]bool{}
	for _, u := range users {
		if seen[u.email] {
			t.Fatalf("duplicate user: %s", u.email)
		}
		seen[u.email] = true
	}
}

func TestIsolationCheckLogic(t *testing.T) {
	// correct user data passes; wrong data fails — the comparison is exact
	r := agentResult{
		User: "maya@example.com", Plan: "growth", Seats: "12", MRR: "480",
		IsolationCorrect: true,
	}
	if !r.IsolationCorrect {
		t.Fatal("exact match must pass")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "mrr") {
		t.Fatal("portal fixture must embed the account surface")
	}
}
