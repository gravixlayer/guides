package main

import (
	"strings"
	"testing"
)

func truthFacts() map[string]string {
	out := map[string]string{}
	for k, v := range caseTruth {
		out[k] = v
	}
	return out
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verifyAssembly(truthFacts()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsWrongLossAmount(t *testing.T) {
	facts := truthFacts()
	facts["loss_amount"] = "184251.00"
	if exact, detail := verifyAssembly(facts); exact {
		t.Fatal("wrong loss amount must fail")
	} else if !strings.Contains(detail, "loss_amount") {
		t.Fatalf("verdict must name the mismatching field: %s", detail)
	}
}

func TestVerdictRejectsMissingField(t *testing.T) {
	facts := truthFacts()
	delete(facts, "status")
	if exact, _ := verifyAssembly(facts); exact {
		t.Fatal("missing field must fail")
	}
}

func TestSeedsPartitionTheTruth(t *testing.T) {
	// system a holds coverage facts only, system b holds loss facts only —
	// neither alone is the case file; that is the integration problem
	a, _ := systemASeed()
	b, _ := systemBSeed()
	if strings.Contains(a, "CLM-") {
		t.Fatal("system a must not know claims")
	}
	if strings.Contains(b, "POL-") {
		t.Fatal("system b must not know policies")
	}
	if !strings.Contains(a, "POL-88412-HM") || !strings.Contains(b, "CLM-2024-0884") {
		t.Fatal("each system must hold its own truth")
	}
}

func TestAssemblyFormat(t *testing.T) {
	file := assembleCaseFile(truthFacts())
	if !strings.Contains(file, "Harrow Manufacturing LLC") || !strings.Contains(file, "184250.00") {
		t.Fatal("case file must carry every fact")
	}
}

func TestFixturesEmbed(t *testing.T) {
	if !strings.Contains(systemASource, "export") || !strings.Contains(systemBSource, "export") {
		t.Fatal("both systems must embed their export mechanism")
	}
}
