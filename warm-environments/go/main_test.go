package main

import (
	"strings"
	"testing"
)

type fakeMachine struct {
	log     *[]string
	survive bool
	files   map[string]string
	paused  bool
}

func (f *fakeMachine) id() string                  { return "fake" }
func (f *fakeMachine) writeFile(p, c string) error { f.files[p] = c; return nil }
func (f *fakeMachine) kill() error                 { return nil }
func (f *fakeMachine) pause() error                { *f.log = append(*f.log, "pause"); f.paused = true; return nil }
func (f *fakeMachine) resume() error               { *f.log = append(*f.log, "resume"); return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := command + " " + strings.Join(args, " ")
	if strings.Contains(joined, "seq 1 50") {
		return cmdResult{success: true, stdout: "50\n"}, nil
	}
	if command == "cat" && strings.Contains(joined, "CHECKOUT-MARKER") {
		content := f.files["/workspace/customer-app/CHECKOUT-MARKER"]
		if f.paused && !f.survive {
			content = ""
		}
		return cmdResult{success: true, stdout: content}, nil
	}
	return cmdResult{success: true}, nil
}

func TestPrepareWritesStateAndArtifacts(t *testing.T) {
	log := []string{}
	if err := prepareCustomerEnvironment(&fakeMachine{log: &log, files: map[string]string{}}); err != nil {
		t.Fatal(err)
	}
}

func TestPrepareThrowsOnFailure(t *testing.T) {
	log := []string{}
	m := &fakeMachine{log: &log, files: map[string]string{}}
	// break the install response
	m2 := &brokenFake{fakeMachine: m}
	if err := prepareCustomerEnvironment(m2); err == nil {
		t.Fatal("preparation failure must error")
	}
}

type brokenFake struct{ *fakeMachine }

func (b *brokenFake) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	if strings.Contains(strings.Join(args, " "), "seq 1 50") {
		return cmdResult{success: false, stdout: "0\n"}, nil
	}
	return b.fakeMachine.runCmd(command, args, timeout)
}

func TestWarmthProvesSurvival(t *testing.T) {
	log := []string{}
	m, err := measureWarmth(&fakeMachine{log: &log, survive: true, files: map[string]string{}})
	if err != nil {
		t.Fatal(err)
	}
	if !m.stateSurvived {
		t.Fatal("state must survive")
	}
	pauseIdx, resumeIdx := -1, -1
	for i, l := range log {
		if l == "pause" {
			pauseIdx = i
		}
		if l == "resume" {
			resumeIdx = i
		}
	}
	if pauseIdx < 0 || resumeIdx <= pauseIdx {
		t.Fatal("pause must precede resume")
	}
}

func TestWarmthDetectsLoss(t *testing.T) {
	log := []string{}
	m, err := measureWarmth(&fakeMachine{log: &log, survive: false, files: map[string]string{}})
	if err != nil {
		t.Fatal(err)
	}
	if m.stateSurvived {
		t.Fatal("lost state must be detected")
	}
}

func TestRenderReport(t *testing.T) {
	out := renderReport(8000, warmMeasurement{prepareMs: 2000, warmWakeMs: 180, stateSurvived: true})
	if !strings.Contains(out, "8000ms") || !strings.Contains(out, "SURVIVED") || !strings.Contains(out, "44.4x") {
		t.Fatal(out)
	}
}
