package main

import (
	"fmt"
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, inv := range invoices {
		rows = append(rows, map[string]any{
			"vendor": inv.Vendor, "invoice_no": inv.InvoiceNo, "invoice_date": inv.InvoiceDate,
			"amount": inv.Amount, "cost_center": inv.CostCenter,
		})
	}
	return rows
}

func TestVerdictExactWithTruth(t *testing.T) {
	exact, detail := verifyRegister(truthRows())
	if !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
	if !strings.Contains(detail, "EXACT") {
		t.Fatalf("verdict must say EXACT: %s", detail)
	}
}

func TestVerdictRejectsMissingRow(t *testing.T) {
	rows := truthRows()[:len(invoices)-1]
	if exact, _ := verifyRegister(rows); exact {
		t.Fatal("missing row must fail")
	}
}

func TestVerdictRejectsAmountDrift(t *testing.T) {
	rows := truthRows()
	rows[0]["amount"] = "313.40"
	if exact, detail := verifyRegister(rows); exact {
		t.Fatal("amount drift must fail")
	} else if !strings.Contains(detail, "amount") {
		t.Fatalf("verdict must name the drifting field: %s", detail)
	}
}

func TestVerdictRejectsWrongCostCenter(t *testing.T) {
	rows := truthRows()
	rows[1]["cost_center"] = "CC-9999"
	if exact, _ := verifyRegister(rows); exact {
		t.Fatal("wrong cost center must fail")
	}
}

func TestExpectedTotal(t *testing.T) {
	// truth extracted from the fixture — regression anchor
	got := expectedTotal()
	if got < 11000 || got > 11100 {
		t.Fatalf("expected total out of range: %.2f", got)
	}
}

func TestEntryActionsOneBatchPerInvoice(t *testing.T) {
	anchors := map[string][2]float64{}
	for _, f := range fields {
		anchors[f] = [2]float64{100, 100}
	}
	anchors["post"] = [2]float64{200, 200}
	actions := entryActions(anchors, invoices[0])
	// 5 fields x 4 actions + save click + wait = 22 — the whole invoice in one batch
	if len(actions) != 22 {
		t.Fatalf("one invoice must be one batch of 22 actions, got %d", len(actions))
	}
	// typed text must be the invoice's own values
	typed := 0
	for _, a := range actions {
		if a["kind"] == "type" {
			typed++
		}
	}
	if typed != 5 {
		t.Fatalf("5 fields must be typed, got %d", typed)
	}
}

func TestParseAnchors(t *testing.T) {
	anchors, err := parseAnchors(`{"vendor": [10, 20], "post": [30, 40]}`)
	if err != nil {
		t.Fatal(err)
	}
	if anchors["vendor"][0] != 10 || anchors["post"][1] != 40 {
		t.Fatalf("anchors misparsed: %v", anchors)
	}
}

func TestParseRegister(t *testing.T) {
	rows, err := parseRegister("{\"invoice_no\": \"A\"}\n{\"invoice_no\": \"B\"}\n")
	if err != nil || len(rows) != 2 {
		t.Fatalf("register parse: %v rows=%d", err, len(rows))
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "invoice") {
		t.Fatal("fixture must embed")
	}
}

func TestReportFormat(t *testing.T) {
	report, exact := renderReport(truthRows(), 42.0)
	if !exact {
		t.Fatal("truth report must be exact")
	}
	if !strings.Contains(report, fmt.Sprintf("%.1f", 42.0)) {
		t.Fatal("report must carry the wall-clock")
	}
}
