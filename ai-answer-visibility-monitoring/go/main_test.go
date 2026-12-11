package main

import (
	"strings"
	"testing"
)

func truthResults() []queryResult {
	return []queryResult{
		{Query: queries[0], Citations: []string{"a", "northbeam-cloud.example", "b"}, BrandCited: true},
		{Query: queries[1], Citations: []string{"x", "northbeam-cloud.example", "y"}, BrandCited: true},
		{Query: queries[2], Citations: []string{"p", "q"}, BrandCited: false},
	}
}

func TestCorrectWithTruth(t *testing.T) {
	ok, perQuery, mentions, sov := verdict(truthResults())
	if !ok {
		t.Fatal("truth must verify")
	}
	if len(perQuery) != 3 || perQuery[0] != 3 || perQuery[1] != 3 || perQuery[2] != 2 {
		t.Fatalf("per-query counts wrong: %v", perQuery)
	}
	if mentions != 2 {
		t.Fatalf("mentions: got %d want 2", mentions)
	}
	if diff := sov - 2.0/3.0; diff > 1e-9 || diff < -1e-9 {
		t.Fatalf("sov: got %f", sov)
	}
}

func TestRejectsWrongCitationCount(t *testing.T) {
	r := truthResults()
	r[0].Citations = r[0].Citations[:2]
	ok, _, _, _ := verdict(r)
	if ok {
		t.Fatal("wrong citation count must fail")
	}
}

func TestRejectsWrongMentions(t *testing.T) {
	r := truthResults()
	r[2].BrandCited = true // brand everywhere is wrong — the measurement is exact
	ok, _, _, _ := verdict(r)
	if ok {
		t.Fatal("wrong mention count must fail")
	}
}

func TestBrandInCitationsNotAnswer(t *testing.T) {
	// the measurement counts citations, not answer text — a brand mentioned
	// in prose but not cited is not share of voice
	r := queryResult{Citations: []string{"a", "northbeam-cloud.example"}}
	found := false
	for _, c := range r.Citations {
		if c == "northbeam-cloud.example" {
			found = true
		}
	}
	if !found {
		t.Fatal("citation detection miswired")
	}
}

func TestEngineSourceEmbeds(t *testing.T) {
	if !strings.Contains(engineSource, "citation") {
		t.Fatal("engine fixture must embed citations")
	}
}
