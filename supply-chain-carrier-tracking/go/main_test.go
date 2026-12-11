package main

import (
	"strings"
	"testing"
)

func TestNormalizeTable(t *testing.T) {
	cases := map[string]string{
		"IN TRANSIT — LINEHAUL":        "in_transit",
		"en route to destination":      "in_transit",
		"Picked up at origin":          "in_transit",
		"OUT FOR DELIVERY":             "out_for_delivery",
		"Arrived at destination terminal": "at_terminal",
		"EXCEPTION — appt required":    "exception",
		"Held at terminal":             "exception",
		"something entirely novel":     "unknown",
	}
	for raw, want := range cases {
		if got := normalize(raw); got != want {
			t.Fatalf("normalize(%q): got %s want %s", raw, got, want)
		}
	}
}

func truthResults() []trackResult {
	out := []trackResult{}
	for sid, norm := range expectedNormalized {
		out = append(out, trackResult{SID: sid, Carrier: "x", RawStatus: "raw", Normalized: norm})
	}
	return out
}

func TestVerdictExactWithTruth(t *testing.T) {
	ok, exceptions := verdict(truthResults())
	if !ok {
		t.Fatal("truth must verify")
	}
	if len(exceptions) != expectedExceptionCount {
		t.Fatalf("exceptions: got %d want %d", len(exceptions), expectedExceptionCount)
	}
}

func TestVerdictRejectsWrongNormalization(t *testing.T) {
	r := truthResults()
	for i := range r {
		if r[i].SID == "BR-3455" {
			r[i].Normalized = "in_transit" // the dangerous miss: exception read as routine
		}
	}
	ok, _ := verdict(r)
	if ok {
		t.Fatal("mis-normalized exception must fail")
	}
}

func TestVerdictRejectsPartialBatch(t *testing.T) {
	ok, _ := verdict(truthResults()[:4])
	if ok {
		t.Fatal("partial batch must fail")
	}
}

func TestExceptionsAreTheExpectedOnes(t *testing.T) {
	// fixture truth: BR-3455 and SL-7802 are the exceptions
	if expectedNormalized["BR-3455"] != "exception" || expectedNormalized["SL-7802"] != "exception" {
		t.Fatal("fixture truth miswired")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "track") {
		t.Fatal("portal fixture must embed the tracking surface")
	}
}
