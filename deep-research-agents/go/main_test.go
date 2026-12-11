package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func truthResult() researchResult {
	return researchResult{
		Temperature:     "minus 18 celsius",
		LoggingInterval: "15 minutes",
		RevenueShare:    "60 percent",
		Chain:           []string{"doc-meridian", "doc-blueport", "doc-coldchain", "doc-harrow"},
		Hops:            4,
	}
}

func TestCorrectWithTruth(t *testing.T) {
	if !isCorrect(truthResult()) {
		t.Fatal("truth must verify correct")
	}
}

func TestRejectsWrongTemperature(t *testing.T) {
	r := truthResult()
	r.Temperature = "minus 20 celsius"
	if isCorrect(r) {
		t.Fatal("wrong temperature must fail")
	}
}

func TestRejectsShortChain(t *testing.T) {
	r := truthResult()
	r.Chain = []string{"doc-meridian"}
	r.Hops = 1
	if isCorrect(r) {
		t.Fatal("short chain must fail")
	}
}

func TestRejectsMissingRequiredDoc(t *testing.T) {
	r := truthResult()
	r.Chain = []string{"doc-meridian", "doc-blueport", "doc-harrow"}
	if isCorrect(r) {
		t.Fatal("missing doc-coldchain must fail")
	}
}

func TestHopsCanExceedMinimum(t *testing.T) {
	r := truthResult()
	r.Hops = 6
	r.Chain = append(r.Chain, "doc-extra1", "doc-extra2")
	if !isCorrect(r) {
		t.Fatal("extra hops must not fail")
	}
}

func TestCorpusFixtureCarriesRequiredDocs(t *testing.T) {
	// parse the real structure — never string-match formatted JSON
	var corpus struct {
		Docs []struct {
			ID   string   `json:"id"`
			Refs []string `json:"refs"`
		} `json:"docs"`
	}
	if err := json.Unmarshal([]byte(corpusJSON), &corpus); err != nil {
		t.Fatalf("corpus must be valid JSON: %v", err)
	}
	byID := map[string][]string{}
	for _, d := range corpus.Docs {
		byID[d.ID] = d.Refs
	}
	for _, id := range requiredDocs {
		if _, ok := byID[id]; !ok {
			t.Fatalf("corpus must carry %s", id)
		}
	}
	// the hop chain requires the reference structure intact
	found := false
	for _, ref := range byID["doc-meridian"] {
		if ref == "doc-blueport" {
			found = true
		}
	}
	if !found {
		t.Fatal("meridian must reference blueport")
	}
}

func TestResearcherSourceEmbeds(t *testing.T) {
	if !strings.Contains(researcherSource, "def research(") {
		t.Fatal("researcher fixture must embed the research loop")
	}
}
