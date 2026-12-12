package main

import (
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, o := range data {
		e := computeExpected(o)
		rows = append(rows, map[string]any{
			"taxpayer_id": o.TaxpayerID, "income": e.income, "tax": e.tax, "balance": e.balance,
		})
	}
	return rows
}

func TestBracketTaxProgressive(t *testing.T) {
	// first bracket: 11925 at 10% = 1192.50
	if got := bracketTax(11925); got != 1192.50 {
		t.Fatalf("bracket boundary: got %.2f", got)
	}
	// zero income, zero tax
	if got := bracketTax(0); got != 0 {
		t.Fatalf("zero income must be zero tax: %.2f", got)
	}
	// progressive: marginal dollars cost more — tax at 2x income is more than 2x tax at x
	x, twoX := bracketTax(50000), bracketTax(100000)
	if twoX <= 2*x {
		t.Fatalf("progressivity broken: tax(100k)=%.2f vs 2*tax(50k)=%.2f", twoX, 2*x)
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verify(truthRows()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsTaxDrift(t *testing.T) {
	rows := truthRows()
	rows[0]["tax"] = 1.0
	if exact, _ := verify(rows); exact {
		t.Fatal("tax drift must fail")
	}
}

func TestVerdictRejectsCountMismatch(t *testing.T) {
	if exact, _ := verify(truthRows()[:2]); exact {
		t.Fatal("missing return must fail")
	}
}

func TestComputeExpectedKnownValues(t *testing.T) {
	// TP-10232: income 45200+88+0 = 45288 — regression anchor from the verified run
	e := computeExpected(data[1])
	if e.income != 45288 {
		t.Fatalf("income: got %.2f", e.income)
	}
	// 11925*.10 + (45288-11925)*.12 = 1192.50 + 4003.56 = 5196.06
	if e.tax != 5196.06 {
		t.Fatalf("tax: got %.2f", e.tax)
	}
	if e.balance != 96.06 {
		t.Fatalf("balance: got %.2f", e.balance)
	}
}

func TestEntryActionsShape(t *testing.T) {
	anchors := map[string][2]float64{}
	for _, f := range fields {
		anchors[f] = [2]float64{10, 10}
	}
	anchors["compute"] = [2]float64{20, 20}
	actions := entryActions(anchors, data[0])
	if len(actions) != 22 {
		t.Fatalf("one return per batch: got %d actions", len(actions))
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "bracket") && !strings.Contains(appSource, "tax") {
		t.Fatal("fixture must embed")
	}
}
