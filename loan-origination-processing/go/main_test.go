package main

import (
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, a := range data {
		rows = append(rows, map[string]any{
			"application_id": a.ApplicationID, "borrower": a.Borrower,
			"dti": dtiOf(a), "decision": decisionOf(a),
		})
	}
	return rows
}

func TestDTIComputation(t *testing.T) {
	// LN-55201: 2400 / (96000/12) * 100 = 2400/8000*100 = 30.0
	if got := dtiOf(data[0]); got != 30.0 {
		t.Fatalf("dti: got %.2f", got)
	}
}

func TestDecisionBoundary(t *testing.T) {
	// 43.0 exactly is eligible — the boundary is strict inequality
	a := application{AnnualIncome: "100000", MonthlyDebt: "3583.33"}
	dti := dtiOf(a)
	if dti > 43.0 && decisionOf(a) != "refer" {
		t.Fatal("over 43 must refer")
	}
	// LN-55202: 2650/(58000/12)*100 = 54.83 — clearly refer
	if decisionOf(data[1]) != "refer" {
		t.Fatal("high dti must refer")
	}
	// LN-55203: 4300/(120000/12)*100 = 43.0 — exactly at boundary, eligible
	if got := dtiOf(data[2]); got != 43.0 {
		t.Fatalf("boundary case must land at exactly 43.0: got %.2f", got)
	}
	if decisionOf(data[2]) != "eligible" {
		t.Fatal("43.0 exactly must be eligible — the boundary is the point")
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verify(truthRows()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsFlippedDecision(t *testing.T) {
	rows := truthRows()
	rows[0]["decision"] = "refer"
	if exact, _ := verify(rows); exact {
		t.Fatal("flipped decision must fail")
	}
}

func TestVerdictRejectsDTIDrift(t *testing.T) {
	rows := truthRows()
	rows[0]["dti"] = 31.0
	if exact, _ := verify(rows); exact {
		t.Fatal("dti drift must fail")
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "dti") {
		t.Fatal("fixture must embed the DTI computation")
	}
}
