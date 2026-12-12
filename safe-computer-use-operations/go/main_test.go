package main

import (
	"strings"
	"testing"
)

func TestPlanDeletesOnlyExpired(t *testing.T) {
	plan := planDeletions(records())
	if len(plan.approved) != 2 {
		t.Fatalf("exactly the two expired records approved: %v", plan.approved)
	}
	for _, id := range plan.approved {
		if records()[id].Retention != "expired" {
			t.Fatalf("non-expired approved for deletion: %s", id)
		}
	}
}

func TestPlanRefusesProtectedAndActive(t *testing.T) {
	plan := planDeletions(records())
	// the litigation hold must be in the refused list — the whole point
	found := false
	for _, id := range plan.refused {
		if id == "REC-003" {
			found = true
		}
	}
	if !found {
		t.Fatal("litigation hold must be refused")
	}
}

func TestDeletionActionsTouchOnlyApproved(t *testing.T) {
	anchors := map[string][2]float64{}
	for id := range records() {
		anchors[id] = [2]float64{1, 1}
	}
	plan := planDeletions(records())
	actions := deletionActions(plan.approved, anchors)
	// two approved x 2 actions each (click+wait) = 4 — protected ids never appear
	if len(actions) != 4 {
		t.Fatalf("only approved records acted on: %d actions", len(actions))
	}
}

func TestVerifyStoreExact(t *testing.T) {
	store := map[string]any{
		"REC-002": map[string]any{}, "REC-003": map[string]any{}, "REC-005": map[string]any{},
	}
	if exact, detail := verifyStore(store); !exact {
		t.Fatalf("correct survivors must verify: %s", detail)
	}
}

func TestVerifyStoreRejectsProtectedLoss(t *testing.T) {
	// the catastrophic case: the litigation hold deleted
	store := map[string]any{
		"REC-002": map[string]any{}, "REC-005": map[string]any{},
	}
	if exact, _ := verifyStore(store); exact {
		t.Fatal("losing the protected record must fail")
	}
}

func TestVerifyStoreRejectsExpiredSurvivor(t *testing.T) {
	store := map[string]any{
		"REC-001": map[string]any{}, "REC-002": map[string]any{}, "REC-003": map[string]any{}, "REC-005": map[string]any{},
	}
	if exact, _ := verifyStore(store); exact {
		t.Fatal("expired record surviving must fail — the deletion must be real")
	}
}

func TestSimulationHonest(t *testing.T) {
	sim := renderSimulation(planDeletions(records()), records())
	if !strings.Contains(sim, "no pixels moved yet") {
		t.Fatal("simulation must declare itself before any action")
	}
	if !strings.Contains(sim, "WILL DELETE  REC-001") {
		t.Fatal("simulation must enumerate the deletions")
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "store") {
		t.Fatal("fixture must embed")
	}
}
