package main

import (
	"strings"
	"testing"
)

func TestVerdictExactWithTruth(t *testing.T) {
	endStates := map[string]string{"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
	before := map[string]bool{"teamchat": true, "crmplus": true, "legacyhr": true}
	after := map[string]bool{"teamchat": false, "crmplus": false, "legacyhr": false}
	ok, baseline, revoked := verdict(endStates, before, after)
	if !ok || !baseline || !revoked {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsAccessStillGranted(t *testing.T) {
	// the failure mode that matters: a row disappeared but access still works
	endStates := map[string]string{"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
	before := map[string]bool{"teamchat": true, "crmplus": true, "legacyhr": true}
	after := map[string]bool{"teamchat": true, "crmplus": false, "legacyhr": false}
	ok, _, _ := verdict(endStates, before, after)
	if ok {
		t.Fatal("lingering access must fail — absence of row is not proof")
	}
}

func TestVerdictRejectsBrokenBaseline(t *testing.T) {
	// if access never worked, deprovisioning proves nothing
	endStates := map[string]string{"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
	before := map[string]bool{"teamchat": false, "crmplus": true, "legacyhr": true}
	after := map[string]bool{"teamchat": false, "crmplus": false, "legacyhr": false}
	ok, _, _ := verdict(endStates, before, after)
	if ok {
		t.Fatal("broken baseline must fail")
	}
}

func TestVerdictRejectsWrongEndState(t *testing.T) {
	endStates := map[string]string{"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "deleted"}
	before := map[string]bool{"teamchat": true, "crmplus": true, "legacyhr": true}
	after := map[string]bool{"teamchat": false, "crmplus": false, "legacyhr": false}
	ok, _, _ := verdict(endStates, before, after)
	if ok {
		t.Fatal("legacyhr must end disabled, not deleted")
	}
}

func TestProbeScriptTargetsEmployeeLogin(t *testing.T) {
	// the probe is the employee's own login — anything else is not the truth probe
	if !strings.Contains(probeScript, "employee-login") || !strings.Contains(probeScript, employee) {
		t.Fatal("probe must attempt the employee's own login")
	}
}

func TestConsolesSourceEmbeds(t *testing.T) {
	if !strings.Contains(consolesSource, "deprovision") {
		t.Fatal("consoles fixture must embed the deprovision action")
	}
}
