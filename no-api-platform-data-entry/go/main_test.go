package main

import (
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, c := range claims {
		rows = append(rows, map[string]any{"Claim ID": c.ID, "Provider": c.Provider, "Amount": c.Amount})
	}
	return rows
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verify(truthRows()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsAmountDrift(t *testing.T) {
	rows := truthRows()
	rows[2]["Amount"] = "2915.01"
	if exact, _ := verify(rows); exact {
		t.Fatal("amount drift must fail")
	}
}

func TestVerdictRejectsWrongKeys(t *testing.T) {
	// the backend uses title-case keys — lowercase-shaped rows must not verify
	rows := []map[string]any{}
	for _, c := range claims {
		rows = append(rows, map[string]any{"claim_id": c.ID, "provider": c.Provider, "amount": c.Amount})
	}
	if exact, _ := verify(rows); exact {
		t.Fatal("wrong key shape must fail — verification reads the backend's own schema")
	}
}

func TestVerdictRejectsCountMismatch(t *testing.T) {
	if exact, _ := verify(truthRows()[:2]); exact {
		t.Fatal("missing record must fail")
	}
}

func TestEntryActionsThreeFieldsThenSubmit(t *testing.T) {
	anchors := map[string][2]float64{
		"claim_id": {1, 1}, "provider": {2, 2}, "amount": {3, 3}, "submit": {4, 4},
	}
	actions := entryActions(anchors, claims[0])
	// 3 fields x 4 actions + submit click + wait = 14
	if len(actions) != 14 {
		t.Fatalf("batch shape: %d actions", len(actions))
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "Claim") {
		t.Fatal("legacy fixture must embed")
	}
}
