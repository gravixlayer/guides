package main

import (
	"strings"
	"testing"
)

func TestExpectedAmounts(t *testing.T) {
	// 12.5*180 = 2250, 8*150 = 1200, 6.25*180 = 1125
	amounts := expectedAmounts()
	if amounts[0] != 2250 || amounts[1] != 1200 || amounts[2] != 1125 {
		t.Fatalf("amounts: %v", amounts)
	}
	if expectedTotal() != 4575 {
		t.Fatalf("total: %.2f", expectedTotal())
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	invoices := []map[string]any{}
	for _, a := range expectedAmounts() {
		invoices = append(invoices, map[string]any{"amount": a})
	}
	if exact, detail := verifyInvoices(invoices); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsRateDrift(t *testing.T) {
	// one cent of billing drift is the exact failure mode this guide exists to catch
	invoices := []map[string]any{
		{"amount": 2250.0}, {"amount": 1200.01}, {"amount": 1125.0},
	}
	if exact, _ := verifyInvoices(invoices); exact {
		t.Fatal("one cent of drift must fail")
	}
}

func TestVerdictRejectsMissingInvoice(t *testing.T) {
	invoices := []map[string]any{{"amount": 2250.0}, {"amount": 1200.0}}
	if exact, _ := verifyInvoices(invoices); exact {
		t.Fatal("missing invoice must fail")
	}
}

func TestParseCSVRows(t *testing.T) {
	rows, err := parseCSVRows("consultant,client,hours,rate\nA. Whitfield,Meridian Bank,12.5,180\n")
	if err != nil || len(rows) != 1 {
		t.Fatalf("csv parse: %v rows=%d", err, len(rows))
	}
	if rows[0].Hours != "12.5" {
		t.Fatalf("row: %+v", rows[0])
	}
}

func TestParseCSVRejectsMalformed(t *testing.T) {
	_, err := parseCSVRows("h1,h2\nonly,three,fields\n")
	if err == nil {
		t.Fatal("malformed rows must error — silent truncation is how billing corrupts")
	}
}

func TestBothFixturesEmbed(t *testing.T) {
	if !strings.Contains(trackerSource, "export") || !strings.Contains(invoicerSource, "amount") {
		t.Fatal("both fixtures must embed")
	}
}
