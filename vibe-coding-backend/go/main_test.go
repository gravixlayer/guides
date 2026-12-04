package main

import (
	"strings"
	"testing"
)

func TestAppFixtureIsRealServer(t *testing.T) {
	for _, want := range []string{"HTTPServer", "/healthz", "fixture-shop"} {
		if !strings.Contains(appFixture, want) {
			t.Fatalf("fixture missing %q", want)
		}
	}
}

type fakeMachine struct {
	log     *[]string
	healthy bool
}

func (f *fakeMachine) id() string                  { return "fake" }
func (f *fakeMachine) writeFile(p, c string) error { return nil }
func (f *fakeMachine) kill() error                 { return nil }
func (f *fakeMachine) pause() error                { *f.log = append(*f.log, "pause"); return nil }
func (f *fakeMachine) resume() error               { *f.log = append(*f.log, "resume"); return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "nohup"):
		*f.log = append(*f.log, "boot")
		if !f.healthy {
			return cmdResult{success: false, stderr: "bind error"}, nil
		}
		return cmdResult{success: true, stdout: `{"status":"ok"}`}, nil
	case strings.Contains(joined, "healthz"):
		if f.healthy {
			return cmdResult{success: true, stdout: `{"status":"ok"}`}, nil
		}
		return cmdResult{success: true, stdout: "dead"}, nil
	case strings.Contains(joined, "curl -s"):
		if f.healthy {
			return cmdResult{success: true, stdout: "<h1>fixture-shop</h1>"}, nil
		}
		return cmdResult{success: true}, nil
	}
	return cmdResult{success: true}, nil
}

func TestScaffoldBootsAndProves(t *testing.T) {
	log := []string{}
	proof, err := scaffoldAndRun(&fakeMachine{log: &log, healthy: true})
	if err != nil {
		t.Fatal(err)
	}
	if !proof.healthy || !proof.servingHTML {
		t.Fatalf("want healthy+serving, got %+v", proof)
	}
}

func TestScaffoldRaisesOnBootFailure(t *testing.T) {
	log := []string{}
	if _, err := scaffoldAndRun(&fakeMachine{log: &log, healthy: false}); err == nil {
		t.Fatal("boot failure must error")
	}
}

func TestWarmResumeOrder(t *testing.T) {
	log := []string{}
	warm, err := proveWarmResume(&fakeMachine{log: &log, healthy: true})
	if err != nil {
		t.Fatal(err)
	}
	if !warm.survivedPause {
		t.Fatal("healthy machine must survive")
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

func TestRenderReport(t *testing.T) {
	out := renderReport(scaffoldProof{healthy: true, servingHTML: true}, warmProof{survivedPause: true, latencyMs: 180}, 22.5)
	if !strings.Contains(out, "healthy") || !strings.Contains(out, "180ms") {
		t.Fatal(out)
	}
}
