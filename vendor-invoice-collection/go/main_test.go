package main

import (
	"strconv"
	"strings"
	"testing"
)

func TestExpectedTotalsArithmetic(t *testing.T) {
	// the fixture truth: 312.40 + 88.15 + 1450.00 + 204.99 + 67.50 + 120.00 = 2243.04
	var sum float64
	count := 0
	for _, v := range vendors {
		for _, inv := range v.invoices {
			amt, err := strconv.ParseFloat(inv[1], 64)
			if err != nil {
				t.Fatalf("bad amount %s: %v", inv[1], err)
			}
			sum += amt
			count++
		}
	}
	if count != expectedInvoiceCount {
		t.Fatalf("fixture count: got %d want %d", count, expectedInvoiceCount)
	}
	if diff := sum - expectedTotal; diff > 0.005 || diff < -0.005 {
		t.Fatalf("fixture total: got %f want %f", sum, expectedTotal)
	}
}

func truthCollected() []collectedInvoice {
	out := []collectedInvoice{}
	for _, v := range vendors {
		for _, inv := range v.invoices {
			amt, _ := strconv.ParseFloat(inv[1], 64)
			out = append(out, collectedInvoice{Vendor: v.id, InvoiceID: inv[0], Total: amt, Bytes: 1000})
		}
	}
	return out
}

func TestVerdictExactWithTruth(t *testing.T) {
	ok, total := verdict(truthCollected())
	if !ok {
		t.Fatalf("truth must verify, total %f", total)
	}
	if diff := total - expectedTotal; diff > 0.005 || diff < -0.005 {
		t.Fatalf("total: got %f want %f", total, expectedTotal)
	}
}

func TestVerdictRejectsMissingInvoice(t *testing.T) {
	ok, _ := verdict(truthCollected()[:5])
	if ok {
		t.Fatal("5/6 invoices must fail")
	}
}

func TestVerdictRejectsTotalDrift(t *testing.T) {
	c := truthCollected()
	c[2].Total += 0.50
	ok, _ := verdict(c)
	if ok {
		t.Fatal("50-cent drift must fail")
	}
}

func TestExtractorCarriesIntegrityCheck(t *testing.T) {
	// the extractor must parse both invoice id and total from PDF bytes —
	// the integrity proof that the right document downloaded
	if !strings.Contains(extractorSource, "INVOICE") || !strings.Contains(extractorSource, "TOTAL") {
		t.Fatal("extractor must verify both invoice id and total")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "INV-") {
		t.Fatal("portal fixture must embed the invoice surface")
	}
}
