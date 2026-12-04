package main

import (
	"strings"
	"testing"
)

type fakeMachine struct {
	terminal string
	echoes   bool
}

func (f *fakeMachine) id() string                  { return "rt-fake" }
func (f *fakeMachine) writeFile(p, c string) error { return nil }
func (f *fakeMachine) kill() error                 { return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := command + " " + strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "command -v"):
		if f.terminal == "" {
			return cmdResult{success: false}, nil
		}
		return cmdResult{success: true, stdout: f.terminal + "\n"}, nil
	case strings.HasPrefix(joined, "cat"):
		if f.echoes {
			return cmdResult{success: true, stdout: probeString + "\n"}, nil
		}
		return cmdResult{success: true}, nil
	}
	return cmdResult{success: true}, nil
}

type fakeDisplay struct {
	log   *[]string
	shots int
}

func (d *fakeDisplay) enable(rid string) error {
	*d.log = append(*d.log, "display:enable")
	return nil
}
func (d *fakeDisplay) status(rid string) (string, error) { return `{"enabled":true}`, nil }
func (d *fakeDisplay) typeText(rid, text string) error {
	*d.log = append(*d.log, "type:"+text)
	return nil
}
func (d *fakeDisplay) press(rid, key string) error {
	*d.log = append(*d.log, "press:"+key)
	return nil
}
func (d *fakeDisplay) screenshot(rid string) (string, error) {
	d.shots++
	return strings.Repeat("x", d.shots*10), nil
}

func TestDiscoverTerminalProbesHonestly(t *testing.T) {
	terminal, err := discoverTerminal(&fakeMachine{terminal: "/usr/bin/xterm"})
	if err != nil || terminal != "/usr/bin/xterm" {
		t.Fatalf("got %q err %v", terminal, err)
	}
}

func TestDiscoverTerminalThrowsWithoutTerminal(t *testing.T) {
	if _, err := discoverTerminal(&fakeMachine{terminal: ""}); err == nil {
		t.Fatal("missing terminal must error")
	}
}

func TestInputInjectionTypesProbeAndPressesEnter(t *testing.T) {
	log := []string{}
	proof, err := proveInputInjection(&fakeDisplay{log: &log}, &fakeMachine{terminal: "/usr/bin/xterm", echoes: true})
	if err != nil {
		t.Fatal(err)
	}
	if !proof.matches {
		t.Fatal("echoing machine must match")
	}
	joined := strings.Join(log, " ")
	if !strings.Contains(joined, "type:"+probeString) || !strings.Contains(joined, "press:enter") {
		t.Fatalf("input sequence wrong: %v", log)
	}
	if log[0] != "display:enable" {
		t.Fatal("display must be enabled before typing")
	}
}

func TestInputInjectionReportsMismatchHonestly(t *testing.T) {
	log := []string{}
	proof, err := proveInputInjection(&fakeDisplay{log: &log}, &fakeMachine{terminal: "/usr/bin/xterm", echoes: false})
	if err != nil {
		t.Fatal(err)
	}
	if proof.matches {
		t.Fatal("silent machine must not match")
	}
}

func TestVisualEvidenceComparesContent(t *testing.T) {
	log := []string{}
	visual, err := captureVisualEvidence(&fakeDisplay{log: &log}, &fakeMachine{})
	if err != nil {
		t.Fatal(err)
	}
	if !visual.differs {
		t.Fatal("distinct screenshots must differ")
	}
}

func TestRenderReport(t *testing.T) {
	out := renderReport(
		injectionProof{typed: probeString, echoed: probeString, matches: true},
		visualEvidence{beforeBytes: 100, afterBytes: 120, differs: true}, 45.2)
	if !strings.Contains(out, "PROOF HOLDS") || !strings.Contains(out, "no API, no DOM") {
		t.Fatal(out)
	}
}
