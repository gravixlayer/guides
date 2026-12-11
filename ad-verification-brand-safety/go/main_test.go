package main

import (
	"strings"
	"testing"
)

func truthResult() verifyResult {
	return verifyResult{
		Placements: []placement{
			{AdID: "ad-1", Advertiser: "northbeam-cloud.example", Adjacent: "safe-content"},
			{AdID: "ad-2", Advertiser: "other-brand.example", Adjacent: "safe-content"},
			{AdID: "ad-3", Advertiser: "northbeam-cloud.example", Adjacent: "violating-content"},
		},
		BrandPlacements: 2,
		Violations:      []placement{{AdID: "ad-3", Advertiser: "northbeam-cloud.example", Adjacent: "violating-content"}},
	}
}

func TestCorrectWithTruth(t *testing.T) {
	if !isCorrect(truthResult(), true) {
		t.Fatal("truth must verify correct")
	}
}

func TestFailsWhenShellNotClean(t *testing.T) {
	// if curl sees the ads, the evasion premise is broken — nothing is proven
	if isCorrect(truthResult(), false) {
		t.Fatal("dirty control must fail")
	}
}

func TestFailsOnWrongViolationCount(t *testing.T) {
	r := truthResult()
	r.Violations = nil
	if isCorrect(r, true) {
		t.Fatal("missing violation must fail")
	}
}

func TestFailsOnWrongViolatingAd(t *testing.T) {
	r := truthResult()
	r.Violations[0].AdID = "ad-1"
	if isCorrect(r, true) {
		t.Fatal("wrong violating ad must fail")
	}
}

func TestFailsOnWrongTotal(t *testing.T) {
	r := truthResult()
	r.Placements = r.Placements[:2]
	if isCorrect(r, true) {
		t.Fatal("missing placement must fail")
	}
}

func TestPublisherSourceEmbeds(t *testing.T) {
	if !strings.Contains(publisherSource, "ad-slot") {
		t.Fatal("publisher fixture must embed the ad surface")
	}
}
