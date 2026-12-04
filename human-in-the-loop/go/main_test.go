package main

import (
	"strings"
	"testing"
)

func TestPortalHasMfaWallAndAccount(t *testing.T) {
	if !strings.Contains(portal, "482916") {
		t.Fatal("MFA code missing")
	}
	if !strings.Contains(portal, "Verification required") {
		t.Fatal("MFA wall missing")
	}
	if !strings.Contains(portal, "Balance: $12,480.20") {
		t.Fatal("account page missing")
	}
}

func TestEvalTextUnwrapsResponseShapes(t *testing.T) {
	if evalText(map[string]any{"value": "v"}) != "v" {
		t.Fatal("value unwrap")
	}
	if evalText("plain") != "plain" {
		t.Fatal("string passthrough")
	}
}

func TestVerdictRequiresAllFourConditions(t *testing.T) {
	full := handoffProof{true, true, true, true}
	if !strings.Contains(verdict(full), "HOLDS") {
		t.Fatal("full proof must hold")
	}
	for i, p := range []handoffProof{
		{false, true, true, true},
		{true, false, true, true},
		{true, true, false, true},
		{true, true, true, false},
	} {
		if strings.Contains(verdict(p), "HOLDS") {
			t.Fatalf("broken link %d must fail the proof", i)
		}
	}
}

type fakeMachine struct {
	rtID   string
	writes []string
	killed bool
}

func (f *fakeMachine) id() string { return f.rtID }

func (f *fakeMachine) writeFile(path, content string) error {
	f.writes = append(f.writes, path)
	return nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	if strings.Contains(joined, "curl -sf") {
		return cmdResult{stdout: "up", success: true}, nil
	}
	return cmdResult{stdout: "ok", success: true}, nil
}

func (f *fakeMachine) kill() error {
	f.killed = true
	return nil
}

type fakeBrowser struct {
	title              string
	controlMode        string
	humanModeFillTries int
	closed             []string
}

func (f *fakeBrowser) open(runtimeID string, headless bool) (string, error) { return "br-fake", nil }

func (f *fakeBrowser) close(runtimeID, browserID string) {
	f.closed = append(f.closed, browserID)
}

func (f *fakeBrowser) navigate(runtimeID, browserID, url string) error { return nil }

func (f *fakeBrowser) fill(runtimeID, browserID string, target map[string]string, text string) error {
	if f.controlMode == "human" {
		f.humanModeFillTries++
		return errHumanMode()
	}
	if target["value"] == "#code" && text == "482916" {
		f.title = "Account"
	}
	return nil
}

func errHumanMode() error { return &humanModeError{} }

type humanModeError struct{}

func (e *humanModeError) Error() string { return "409 control mode is human" }

func (f *fakeBrowser) click(runtimeID, browserID string, target map[string]string) error { return nil }

func (f *fakeBrowser) evaluate(runtimeID, browserID, expression string) (any, error) {
	return map[string]any{"value": f.title}, nil
}

func (f *fakeBrowser) view(runtimeID, browserID, role string) (string, error) {
	return "https://watch.example.com/view?vt=tok", nil
}

func (f *fakeBrowser) setControlMode(runtimeID, browserID, mode string) error {
	f.controlMode = mode
	return nil
}

func TestHandoffProofHoldsInVerifyMode(t *testing.T) {
	// the live-view probe hits the network in production — in unit scope the
	// probe is stubbed, exactly what the seam exists for
	orig := probeURL
	probeURL = func(url string) bool { return true }
	defer func() { probeURL = orig }()

	fake := &fakeMachine{rtID: "rt-fake"}
	b := &fakeBrowser{title: "Verification required", controlMode: "agent"}
	create := func() (machine, error) { return fake, nil }
	proof, err := run(create, b, false)
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if !proof.agentBlockedDuringHuman {
		t.Fatal("agent input in human mode must be rejected")
	}
	if !proof.agentResumedAfterHandback {
		t.Fatal("agent must resume after handback")
	}
	if !proof.flowCompleted {
		t.Fatal("flow must complete through the wall")
	}
	if !proof.viewLinkLive {
		t.Fatal("view link probe must pass")
	}
	if !strings.Contains(verdict(proof), "HANDOFF PROOF HOLDS") {
		t.Fatal("verdict must hold")
	}
	if b.humanModeFillTries != 1 {
		t.Fatalf("expected exactly one blocked attempt, got %d", b.humanModeFillTries)
	}
	if !fake.killed || len(b.closed) != 1 {
		t.Fatal("cleanup incomplete")
	}
}

func TestCrashStillDestroysMachine(t *testing.T) {
	fake := &fakeMachine{rtID: "rt-fake"}
	b := &fakeBrowser{title: "Verification required"}
	b.setControlMode("rt", "br", "agent")
	create := func() (machine, error) { return fake, nil }
	// explode at the wall-drive step
	navFail := &crashBrowser{fakeBrowser: b}
	run(create, navFail, false)
	if !fake.killed {
		t.Fatal("machine leaked on crash path")
	}
}

type crashBrowser struct{ *fakeBrowser }

func (c *crashBrowser) navigate(runtimeID, browserID, url string) error {
	return &humanModeError{}
}
