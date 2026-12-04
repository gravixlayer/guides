package main

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

func TestParseArgsDefaults(t *testing.T) {
	a, err := parseArgs([]string{})
	if err != nil {
		t.Fatal(err)
	}
	if a.pauseSeconds != 15 || a.runSeconds != 6 {
		t.Fatalf("defaults wrong: %+v", a)
	}
}

func TestParseArgsRejectsInvalid(t *testing.T) {
	if _, err := parseArgs([]string{"--pause-seconds", "0"}); err == nil {
		t.Fatal("expected error for 0")
	}
	if _, err := parseArgs([]string{"--run-seconds", "abc"}); err == nil {
		t.Fatal("expected error for abc")
	}
}

func unbrokenLines(n int) []string {
	var lines []string
	for i := 1; i <= n; i++ {
		lines = append(lines, fmt.Sprintf("%d %.2f", i, float64(i)*0.2))
	}
	return lines
}

func TestAnalyzeUnbrokenFrozenPasses(t *testing.T) {
	p := analyzeLog(unbrokenLines(60), 15.0)
	if !p.sequenceUnbroken || !p.clockFrozen {
		t.Fatalf("expected proof to hold: %+v", p)
	}
}

func TestAnalyzeRestartedSequenceBreaks(t *testing.T) {
	lines := unbrokenLines(30)
	for i := 1; i <= 30; i++ {
		lines = append(lines, fmt.Sprintf("%d %.2f", i, 30.0+float64(i)*0.2)) // seq restarts at 1
	}
	if analyzeLog(lines, 15.0).sequenceUnbroken {
		t.Fatal("restart must break the proof")
	}
}

func TestAnalyzeClockGapBreaksFrozen(t *testing.T) {
	lines := unbrokenLines(30)
	for i := 30; i < 60; i++ {
		lines = append(lines, fmt.Sprintf("%d %.2f", i+1, float64(i)*0.2+20.0)) // guest clock jumped
	}
	if analyzeLog(lines, 15.0).clockFrozen {
		t.Fatal("clock gap must break frozen")
	}
}

func TestRenderVerdictReflectsConditions(t *testing.T) {
	holds := pauseProof{totalLines: 100, maxGapSeconds: 0.2, pausedWallSeconds: 15, sequenceUnbroken: true, clockFrozen: true}
	if !strings.Contains(renderProof(holds), "HOLDS") {
		t.Fatal("expected HOLDS")
	}
	holds.sequenceUnbroken = false
	if !strings.Contains(renderProof(holds), "FAILED") {
		t.Fatal("expected FAILED")
	}
}

type fakeSandbox struct {
	logText    string
	calls      []string
	failLaunch bool
}

func (f *fakeSandbox) WriteFile(path, content string) error {
	if !strings.HasSuffix(path, "counter.py") || content != counter {
		return fmt.Errorf("unexpected write")
	}
	return nil
}
func (f *fakeSandbox) ReadFile(path string) (string, error) { return f.logText, nil }
func (f *fakeSandbox) RunCommand(command string, args ...string) error {
	f.calls = append(f.calls, "run_cmd")
	if f.failLaunch {
		return fmt.Errorf("launch boom")
	}
	return nil
}
func (f *fakeSandbox) Pause() error  { f.calls = append(f.calls, "pause"); return nil }
func (f *fakeSandbox) Resume() error { f.calls = append(f.calls, "resume"); return nil }
func (f *fakeSandbox) Kill() error   { f.calls = append(f.calls, "kill"); return nil }

func TestRunFullLifecycleOnFake(t *testing.T) {
	fake := &fakeSandbox{logText: strings.Join(unbrokenLines(80), "\n")}
	p, err := run(func(ctx context.Context) (sandbox, error) { return fake, nil }, args{pauseSeconds: 1, runSeconds: 1})
	if err != nil {
		t.Fatal(err)
	}
	if !p.sequenceUnbroken {
		t.Fatal("expected unbroken")
	}
	joined := strings.Join(fake.calls, ",")
	for _, want := range []string{"pause", "resume", "kill"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %s in %s", want, joined)
		}
	}
	if strings.Index(joined, "pause") > strings.Index(joined, "resume") {
		t.Fatal("pause must precede resume")
	}
}

func TestRunKillsEvenWhenLaunchFails(t *testing.T) {
	fake := &fakeSandbox{failLaunch: true}
	_, err := run(func(ctx context.Context) (sandbox, error) { return fake, nil }, args{pauseSeconds: 1, runSeconds: 1})
	if err == nil {
		t.Fatal("expected launch error")
	}
	if !strings.Contains(strings.Join(fake.calls, ","), "kill") {
		t.Fatal("kill must happen even on failure")
	}
}
