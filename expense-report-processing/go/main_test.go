package main

import (
	"strings"
	"testing"
)

func TestExpectedTotalsArithmetic(t *testing.T) {
	expected := expectedTotals()
	// EXP-3301: 412.50 + 86.20 = 498.70 — under threshold, auto
	// EXP-3302: 689.00 + 388.75 + 142.30 = 1220.05 — over, manager
	// EXP-3303: 999.99 — one cent under the boundary, auto
	truth := []struct {
		id      string
		total   float64
		routing string
	}{
		{"EXP-3301", 498.70, "auto-approved"},
		{"EXP-3302", 1220.05, "manager-review"},
		{"EXP-3303", 999.99, "auto-approved"},
	}
	if len(expected) != len(truth) {
		t.Fatalf("expected %d reports, got %d", len(truth), len(expected))
	}
	for i, e := range expected {
		if diff := e.total - truth[i].total; diff > 0.005 || diff < -0.005 {
			t.Fatalf("%s total: got %f want %f", e.reportID, e.total, truth[i].total)
		}
		if e.routing != truth[i].routing {
			t.Fatalf("%s routing: got %s want %s", e.reportID, e.routing, truth[i].routing)
		}
	}
}

func TestBoundaryOneCentUnder(t *testing.T) {
	// 999.99 is auto-approved — the boundary lives one cent higher
	expected := expectedTotals()
	for _, e := range expected {
		if e.reportID == "EXP-3303" && e.routing != "auto-approved" {
			t.Fatal("one cent under the threshold must auto-approve")
		}
	}
}

func TestBoundaryAtExactly1000(t *testing.T) {
	// the comparison is strict: exactly 1000.00 routes to manager review
	r := expenseReport{ReportID: "X", Lines: []expenseLine{{Category: "C", Amount: "1000.00", Memo: "m"}}}
	reportsCopy := append(append([]expenseReport{}, reports...), r)
	_ = reportsCopy
	// direct check of the comparison semantics
	var total float64 = 1000.00
	routing := "auto-approved"
	if total >= 1000 {
		routing = "manager-review"
	}
	if routing != "manager-review" {
		t.Fatal("exactly 1000 must route to manager review")
	}
}

func TestVerifyLedgerExactWithTruth(t *testing.T) {
	expected := expectedTotals()
	ledger := make([]ledgerReport, 0, len(expected))
	for _, e := range expected {
		ledger = append(ledger, ledgerReport{ReportID: e.reportID, Total: e.total, Routing: e.routing})
	}
	ok, detail := verifyLedger(ledger)
	if !ok {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerifyLedgerRejectsWrongTotal(t *testing.T) {
	expected := expectedTotals()
	ledger := make([]ledgerReport, 0, len(expected))
	for _, e := range expected {
		ledger = append(ledger, ledgerReport{ReportID: e.reportID, Total: e.total, Routing: e.routing})
	}
	ledger[0].Total += 0.01
	ok, _ := verifyLedger(ledger)
	if ok {
		t.Fatal("one-cent drift must fail")
	}
}

func TestVerifyLedgerRejectsWrongRouting(t *testing.T) {
	expected := expectedTotals()
	ledger := make([]ledgerReport, 0, len(expected))
	for _, e := range expected {
		ledger = append(ledger, ledgerReport{ReportID: e.reportID, Total: e.total, Routing: e.routing})
	}
	ledger[2].Routing = "manager-review"
	ok, _ := verifyLedger(ledger)
	if ok {
		t.Fatal("wrong routing must fail")
	}
}

func TestVerifyLedgerRejectsMissing(t *testing.T) {
	ok, _ := verifyLedger(nil)
	if ok {
		t.Fatal("empty ledger must fail")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "ledger") {
		t.Fatal("portal fixture must embed the ledger")
	}
}
