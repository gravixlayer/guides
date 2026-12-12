package main

import (
	"strings"
	"testing"
)

func TestExpectedAuthDeterministic(t *testing.T) {
	// the same facts must always produce the same auth — it is a pure function
	a, b := expectedAuth(), expectedAuth()
	if a != b {
		t.Fatal("auth computation must be deterministic")
	}
	if !strings.HasPrefix(a, "AUTH-") || len(a) != len("AUTH-")+8 {
		t.Fatalf("auth shape: %s", a)
	}
}

func TestVerifyAuthExact(t *testing.T) {
	result := authResult{logged: expectedAuth(), expected: expectedAuth()}
	if exact, detail := verifyAuth(result); !exact {
		t.Fatalf("matching auth must verify: %s", detail)
	}
}

func TestVerifyAuthRejectsWrong(t *testing.T) {
	result := authResult{logged: "AUTH-DEADBEEF", expected: expectedAuth()}
	if exact, _ := verifyAuth(result); exact {
		t.Fatal("wrong auth must fail")
	}
}

func TestVerifyAuthRejectsEmpty(t *testing.T) {
	// empty == empty would pass a naive comparison — the non-empty guard matters
	result := authResult{logged: "", expected: ""}
	if exact, _ := verifyAuth(result); exact {
		t.Fatal("empty auth must fail even when both sides empty")
	}
}

func TestPayerEntryCoversAllFacts(t *testing.T) {
	anchors := map[string][2]float64{"submit": {9, 9}}
	for _, f := range payerFields {
		anchors[f] = [2]float64{1, 1}
	}
	facts := map[string]string{}
	for _, f := range payerFields {
		facts[f] = "x"
	}
	actions := payerEntryActions(anchors, facts)
	typed := 0
	for _, a := range actions {
		if a["kind"] == "type" {
			typed++
		}
	}
	if typed != 5 {
		t.Fatalf("all five facts must be typed: %d", typed)
	}
}

func TestBothFixturesEmbed(t *testing.T) {
	if !strings.Contains(ehrSource, "referral") {
		t.Fatal("ehr fixture must embed the export")
	}
	if !strings.Contains(payerSource, "auth") {
		t.Fatal("payer fixture must embed the auth computation")
	}
}

func TestClinicalSeedValid(t *testing.T) {
	seed, err := clinicalSeed()
	if err != nil || !strings.Contains(seed, "PT-448201") {
		t.Fatalf("seed: %v %s", err, seed)
	}
}
