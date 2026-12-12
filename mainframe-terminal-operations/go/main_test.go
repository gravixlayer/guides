package main

import (
	"strings"
	"testing"
)

func truthStore() store {
	entered := []storeEntry{}
	for _, p := range policies {
		entered = append(entered, storeEntry{PolicyNo: p.PolicyNo, Insured: p.Insured, Premium: p.Premium})
	}
	return store{Entered: entered}
}

func TestExpectedTotal(t *testing.T) {
	// 12480.00 + 8920.50 + 23150.25 + 15670.00 = 60220.75 — the verified batch total
	if got := expectedTotal(); got != 60220.75 {
		t.Fatalf("batch total: %.2f", got)
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verifyStore(truthStore()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsPremiumDrift(t *testing.T) {
	s := truthStore()
	s.Entered[0].Premium = "12480.01"
	if exact, _ := verifyStore(s); exact {
		t.Fatal("premium drift must fail")
	}
}

func TestVerdictRejectsWrongInsured(t *testing.T) {
	s := truthStore()
	s.Entered[1].Insured = "Wrong Name"
	if exact, _ := verifyStore(s); exact {
		t.Fatal("wrong insured must fail")
	}
}

func TestVerdictRejectsMissingPolicy(t *testing.T) {
	s := truthStore()
	s.Entered = s.Entered[:3]
	if exact, _ := verifyStore(s); exact {
		t.Fatal("missing policy must fail")
	}
}

func TestEntryIsKeyboardDriven(t *testing.T) {
	// the 3270 discipline: exactly one click (screen focus), then keyboard only
	actions := policyEntryActions([2]float64{100, 100}, policies[0])
	clicks, presses, types := 0, 0, 0
	for _, a := range actions {
		switch a["kind"] {
		case "click":
			clicks++
		case "press":
			presses++
		case "type":
			types++
		}
	}
	if clicks != 1 {
		t.Fatalf("exactly one focusing click — positional entry is keyboard-driven: %d clicks", clicks)
	}
	// PENT + 3 fields typed; Return x2 + Tab x2 pressed
	if types != 4 || presses != 4 {
		t.Fatalf("transaction shape: %d types %d presses", types, presses)
	}
}

func TestTransactionIsPENT(t *testing.T) {
	actions := policyEntryActions([2]float64{100, 100}, policies[0])
	first := actions[2]
	if first["kind"] != "type" {
		t.Fatal("transaction entry must begin with typing")
	}
	key, _ := first["key"].(map[string]any)
	if key["text"] != "PENT" {
		t.Fatalf("the PENT transaction is the entry point: %v", key["text"])
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "PENT") && !strings.Contains(appSource, "store") {
		t.Fatal("terminal fixture must embed")
	}
}
