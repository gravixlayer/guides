package main

import (
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, c := range data {
		e := adjudicateOf(c)
		rows = append(rows, map[string]any{
			"claim_id": c.ClaimID, "outcome": e.outcome, "payment": e.payment,
		})
	}
	return rows
}

func TestAdjudicationChain(t *testing.T) {
	// CLM-90011: 18500 - 1000 = 17500 net, under cap — approved
	if e := adjudicateOf(data[0]); e.outcome != "approved" || e.payment != 17500 {
		t.Fatalf("approved chain: %+v", e)
	}
	// CLM-90012: 950 <= 1000 deductible — denied, zero
	if e := adjudicateOf(data[1]); e.outcome != "denied" || e.payment != 0 {
		t.Fatalf("denied chain: %+v", e)
	}
	// CLM-90013: 260000-5000=255000 over 200000 cap — partial at cap
	if e := adjudicateOf(data[2]); e.outcome != "partial" || e.payment != 200000 {
		t.Fatalf("partial chain: %+v", e)
	}
	// CLM-90014: loss exactly at deductible — denied (boundary, strict <=)
	if e := adjudicateOf(data[3]); e.outcome != "denied" || e.payment != 0 {
		t.Fatalf("boundary at deductible must deny: %+v", e)
	}
}

func TestCapBoundaryExact(t *testing.T) {
	// net exactly at the cap is approved in full, not partial — strict inequality
	c := claim{LossAmount: "201000", Deductible: "1000", CoverageLimit: "200000"}
	if e := adjudicateOf(c); e.outcome != "approved" || e.payment != 200000 {
		t.Fatalf("net exactly at cap must be approved: %+v", e)
	}
	c2 := claim{LossAmount: "201000.01", Deductible: "1000", CoverageLimit: "200000"}
	if e := adjudicateOf(c2); e.outcome != "partial" {
		t.Fatalf("one cent over cap must be partial: %+v", e)
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verify(truthRows()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsWrongOutcome(t *testing.T) {
	rows := truthRows()
	rows[1]["outcome"] = "approved"
	if exact, _ := verify(rows); exact {
		t.Fatal("paying a denied claim must fail")
	}
}

func TestVerdictRejectsPaymentDrift(t *testing.T) {
	rows := truthRows()
	rows[0]["payment"] = 17501.0
	if exact, _ := verify(rows); exact {
		t.Fatal("payment drift must fail")
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "deductible") {
		t.Fatal("fixture must embed")
	}
}
