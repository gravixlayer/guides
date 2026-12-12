package main

import (
	"strings"
	"testing"
)

func TestCarriersUseDistinctFieldNames(t *testing.T) {
	// the mapping problem is the point: every carrier names the same facts differently
	seen := map[string]map[string]bool{}
	for id, c := range carriers {
		key := strings.Join(c.fields, ",")
		if seen[key] != nil {
			t.Fatalf("carriers share a field structure — the mapping problem is gone")
		}
		seen[key] = map[string]bool{id: true}
	}
}

func TestFieldCountsMatchAppValues(t *testing.T) {
	for id, c := range carriers {
		if len(c.fields) != len(appValues()) {
			t.Fatalf("%s: %d fields vs %d values", id, len(c.fields), len(appValues()))
		}
	}
}

func TestExpectedBestIsCheapest(t *testing.T) {
	cheapest := ""
	for id, q := range expectedQuotes {
		if cheapest == "" || q < expectedQuotes[cheapest] {
			cheapest = id
		}
	}
	if cheapest != expectedBest {
		t.Fatalf("cheapest is %s, expected best is %s", cheapest, expectedBest)
	}
}

func TestVerdictExact(t *testing.T) {
	quotes := map[string]int{"meridian": 54432, "cascade": 52380, "heartland": 60500}
	bound := boundResult{Policy: "POL-X", Premium: 52380}
	if !verdict(quotes, "cascade", bound) {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsWrongQuote(t *testing.T) {
	quotes := map[string]int{"meridian": 54433, "cascade": 52380, "heartland": 60500}
	bound := boundResult{Policy: "POL-X", Premium: 52380}
	if verdict(quotes, "cascade", bound) {
		t.Fatal("wrong quote must fail")
	}
}

func TestVerdictRejectsWrongBest(t *testing.T) {
	quotes := map[string]int{"meridian": 54432, "cascade": 52380, "heartland": 60500}
	bound := boundResult{Policy: "POL-X", Premium: 52380}
	if verdict(quotes, "meridian", bound) {
		t.Fatal("binding the wrong carrier must fail")
	}
}

func TestVerdictRejectsPremiumDriftOnBind(t *testing.T) {
	// the consequential action must bind at the quoted premium — drift is fraud-shaped
	quotes := map[string]int{"meridian": 54432, "cascade": 52380, "heartland": 60500}
	bound := boundResult{Policy: "POL-X", Premium: 52381}
	if verdict(quotes, "cascade", bound) {
		t.Fatal("premium drift on bind must fail")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "cascade") {
		t.Fatal("portal fixture must embed the carriers")
	}
}
