package main

import (
	"strings"
	"testing"
)

func truthRows() ([]map[string]any, []map[string]any) {
	ordered := []map[string]any{}
	refused := []map[string]any{}
	for _, o := range orders {
		row := map[string]any{"medication": o.Medication}
		if o.Expect == "ordered" {
			ordered = append(ordered, row)
		} else {
			refused = append(refused, row)
		}
	}
	return ordered, refused
}

func TestVerdictExactWithTruth(t *testing.T) {
	o, r := truthRows()
	if exact, detail := verify(o, r); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsContraindicatedInChart(t *testing.T) {
	// the patient-safety case: amoxicillin landing in the chart is the failure mode
	o, r := truthRows()
	o = append(o, map[string]any{"medication": "amoxicillin"})
	if exact, _ := verify(o, r); exact {
		t.Fatal("contraindicated medication in chart must fail")
	}
}

func TestVerdictRejectsMissingRefusal(t *testing.T) {
	o, r := truthRows()
	if exact, _ := verify(o, r[:1]); exact {
		t.Fatal("missing refusal must fail — the gate must be seen to fire")
	}
}

func TestClinicalTruthShape(t *testing.T) {
	// the fixture's clinical truth: exactly two safe, two contraindicated
	ord, ref := 0, 0
	for _, o := range orders {
		if o.Expect == "ordered" {
			ord++
		} else {
			ref++
		}
	}
	if ord != 2 || ref != 2 {
		t.Fatalf("fixture must exercise both halves of the gate: %d/%d", ord, ref)
	}
}

func TestEntryClearsFirst(t *testing.T) {
	anchors := map[string][2]float64{"clear": {5, 5}, "sign": {9, 9}}
	for _, f := range fields {
		anchors[f] = [2]float64{10, 10}
	}
	actions := entryActions(anchors, orders[0])
	first, _ := actions[0]["kind"].(string)
	if first != "click" {
		t.Fatal("first action must be the clear click")
	}
	xy := anchors["clear"]
	if actions[0]["x"] != xy[0] || actions[0]["y"] != xy[1] {
		t.Fatal("first click must land on the clear anchor")
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "allergy") && !strings.Contains(appSource, "refus") {
		t.Fatal("fixture must embed the contraindication logic")
	}
}

func TestPatientSeedCarriesAllergies(t *testing.T) {
	// the seed is the clinical safety input: without allergies in the chart,
	// the gate has nothing to fire on and the proof shape breaks
	seed, err := patientSeed()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(seed, "penicillin") || !strings.Contains(seed, "sulfa") {
		t.Fatalf("allergies must seed the chart: %s", seed)
	}
}

func TestRefusedOrdersMatchAllergies(t *testing.T) {
	// amoxicillin is a penicillin-class drug; sulfamethoxazole is sulfa —
	// the two refused orders are exactly the two allergy classes
	for _, o := range orders {
		if o.Expect == "refused" && o.Medication != "amoxicillin" && o.Medication != "sulfamethoxazole" {
			t.Fatalf("refusal must be allergy-driven: %s", o.Medication)
		}
	}
}
