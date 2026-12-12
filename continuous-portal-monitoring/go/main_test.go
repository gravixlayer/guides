package main

import (
	"strings"
	"testing"
)

func truthResult() watchResult {
	return watchResult{
		Transitions: []transition{
			{SID: "SHP-101", Status: "in transit", At: 20},
			{SID: "SHP-101", Status: "at hub", At: 50},
		},
		UnauthorizedCount: 0,
		ReLoginCount:      0,
		FinalAgeSeconds:   78,
		ControlDied:       true,
	}
}

func TestCorrectWithTruth(t *testing.T) {
	ok, continuous, s101 := verdict(truthResult())
	if !ok || !continuous {
		t.Fatal("truth must verify")
	}
	if len(s101) != 2 {
		t.Fatalf("SHP-101 transitions: got %d want 2", len(s101))
	}
}

func TestFailsOnReLogin(t *testing.T) {
	// a re-login means the session lapsed — monitoring was not continuous
	r := truthResult()
	r.ReLoginCount = 1
	ok, continuous, _ := verdict(r)
	if ok || continuous {
		t.Fatal("re-login must break continuity")
	}
}

func TestFailsOnUnauthorizedLapse(t *testing.T) {
	r := truthResult()
	r.UnauthorizedCount = 1
	ok, continuous, _ := verdict(r)
	if ok || continuous {
		t.Fatal("401 lapse must break continuity")
	}
}

func TestFailsWhenControlSurvives(t *testing.T) {
	// if the idle control is still alive, session expiry is broken —
	// the continuity proof means nothing
	r := truthResult()
	r.ControlDied = false
	ok, _, _ := verdict(r)
	if ok {
		t.Fatal("surviving control must fail")
	}
}

func TestFailsOnMissingTransitions(t *testing.T) {
	r := truthResult()
	r.Transitions = r.Transitions[:1]
	ok, _, _ := verdict(r)
	if ok {
		t.Fatal("missing transition must fail — the monitor skipped")
	}
}

func TestCadenceBeatsExpiry(t *testing.T) {
	// the arithmetic heart of the design: 6s cadence < 20s expiry —
	// every poll is activity, so the session can never lapse
	if pollS >= idleExpiryS {
		t.Fatal("cadence must be shorter than idle expiry")
	}
	// and the watch must be long enough to prove the control dies
	if watchS < float64(idleExpiryS)*2 {
		t.Fatal("watch window must exceed expiry twice over")
	}
}

func TestProbeIsSelfValidating(t *testing.T) {
	// the control probe must check both directions: dead token rejected AND
	// fresh sign-in accepted — one-directional evidence is not proof
	if !strings.Contains(probeScript, "dead=") || !strings.Contains(probeScript, "fresh=") {
		t.Fatal("probe must validate both directions")
	}
}

func TestPortalSourceEmbeds(t *testing.T) {
	if !strings.Contains(portalSource, "SHP-101") {
		t.Fatal("portal fixture must embed the shipments")
	}
}
