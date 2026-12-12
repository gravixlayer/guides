package main

import (
	"strings"
	"testing"
)

func truthPack() evidencePack {
	return evidencePack{
		Users:    append([]userRow{}, expectedUsers...),
		Controls: map[string]string{"mfa-required": "enforced", "session-timeout": "30 minutes", "password-policy": "14 chars, rotation 90d", "audit-enabled": "enabled", "log-retention": "365 days", "export-destination": "siem-primary"},
		Findings: []string{"priya@example.com: MFA enrollment pending"},
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	if !verdict(truthPack()) {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsWrongControlState(t *testing.T) {
	pack := truthPack()
	pack.Controls["mfa-required"] = "advisory" // the dangerous misread
	if verdict(pack) {
		t.Fatal("weakened control must fail")
	}
}

func TestVerdictRejectsMissingControl(t *testing.T) {
	pack := truthPack()
	delete(pack.Controls, "log-retention")
	if verdict(pack) {
		t.Fatal("missing control must fail")
	}
}

func TestVerdictRejectsWrongUserMFA(t *testing.T) {
	pack := truthPack()
	pack.Users[2].MFA = "mfa-enrolled" // priya must stay pending
	if verdict(pack) {
		t.Fatal("wrong user mfa must fail")
	}
}

func TestVerdictRejectsMissingFinding(t *testing.T) {
	pack := truthPack()
	pack.Findings = nil
	if verdict(pack) {
		t.Fatal("missing finding must fail — priya's pending MFA is the audit point")
	}
}

func TestVerdictRejectsReorderedUsers(t *testing.T) {
	pack := truthPack()
	pack.Users[0], pack.Users[1] = pack.Users[1], pack.Users[0]
	if verdict(pack) {
		t.Fatal("user order is part of the evidence")
	}
}

func TestConsoleSourceEmbeds(t *testing.T) {
	if !strings.Contains(consoleSource, "mfa") {
		t.Fatal("console fixture must embed the control surfaces")
	}
}
