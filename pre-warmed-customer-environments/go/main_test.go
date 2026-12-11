package main

import (
	"strings"
	"testing"
)

func truthResult() warmResult {
	return warmResult{
		coldSeconds:     10.0,
		resumeMs:        1500.0,
		indexHashBefore: strings.Repeat("a", 64),
		indexHashAfter:  strings.Repeat("a", 64),
		stateIntact:     true,
		packages:        3,
	}
}

func TestCorrectWithTruth(t *testing.T) {
	if !isCorrect(truthResult()) {
		t.Fatal("truth must verify correct")
	}
}

func TestFailsWhenStateChanged(t *testing.T) {
	r := truthResult()
	r.stateIntact = false
	if isCorrect(r) {
		t.Fatal("changed state must fail")
	}
}

func TestFailsWhenHashMalformed(t *testing.T) {
	r := truthResult()
	r.indexHashBefore = "short"
	if isCorrect(r) {
		t.Fatal("malformed hash must fail")
	}
}

func TestFailsWhenResumeNotFaster(t *testing.T) {
	// the whole point: resume must beat cold preparation materially
	r := truthResult()
	r.resumeMs = 9500.0
	if isCorrect(r) {
		t.Fatal("95% of cold is not warm enough")
	}
}

func TestBoundaryResumeAt90Percent(t *testing.T) {
	r := truthResult()
	r.resumeMs = 8999.0
	if !isCorrect(r) {
		t.Fatal("just under 90% must pass")
	}
	r.resumeMs = 9001.0
	if isCorrect(r) {
		t.Fatal("just over 90% must fail")
	}
}

func TestSetupSourceEmbeds(t *testing.T) {
	if !strings.Contains(setupSource, "index_hash") {
		t.Fatal("setup fixture must embed the preparation logic")
	}
}
