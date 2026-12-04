package main

import (
	"os"
	"strings"
	"testing"
)

func TestBuggyBuildLacksEmailValidation(t *testing.T) {
	if strings.Contains(appSource("buggy"), "email required") {
		t.Fatal("buggy build must not validate email")
	}
	if !strings.Contains(appSource("fixed"), "email required") {
		t.Fatal("fixed build must validate email")
	}
}

func TestEvalTextUnwrapsResponseShapes(t *testing.T) {
	if evalText("plain") != "plain" {
		t.Fatal("string passthrough")
	}
	if evalText(map[string]any{"value": "v"}) != "v" {
		t.Fatal("value unwrap")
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
	resultText string
	closed     []string
}

func (f *fakeBrowser) open(runtimeID string, headless bool) (string, error) { return "br-fake", nil }

func (f *fakeBrowser) navigate(runtimeID, browserID, url string) error { return nil }

func (f *fakeBrowser) fill(runtimeID, browserID string, target map[string]string, text string) error {
	return nil
}

func (f *fakeBrowser) click(runtimeID, browserID string, target map[string]string) error { return nil }

func (f *fakeBrowser) evaluate(runtimeID, browserID, expression string) (any, error) {
	return map[string]any{"value": f.resultText}, nil
}

func (f *fakeBrowser) screenshot(runtimeID, browserID string) (string, error) {
	return "cG5nLWJ5dGVz", nil // "png-bytes" base64
}

func (f *fakeBrowser) close(runtimeID, browserID string) {
	f.closed = append(f.closed, browserID)
}

func TestSuitePassesWhenOrderRejected(t *testing.T) {
	t.Setenv("ARTIFACT_DIR", t.TempDir())
	b := &fakeBrowser{resultText: "Rejected: email required"}
	pass, results := runSuite(b, "rt", "br")
	if !pass {
		t.Fatalf("expected pass, results: %v", results)
	}
	if _, err := os.Stat(os.Getenv("ARTIFACT_DIR") + "/check-pass.png"); err != nil {
		t.Fatal("pass screenshot missing")
	}
}

func TestSuiteFailsWhenOrderAccepted(t *testing.T) {
	t.Setenv("ARTIFACT_DIR", t.TempDir())
	b := &fakeBrowser{resultText: "Order confirmed: ord_781"}
	pass, results := runSuite(b, "rt", "br")
	if pass {
		t.Fatal("accepted invalid order must fail the check")
	}
	last := results[len(results)-1]
	if last.ok {
		t.Fatal("the rejection assertion must be the failing step")
	}
}

func TestRedThenGreenLifecycleWithCleanup(t *testing.T) {
	t.Setenv("ARTIFACT_DIR", t.TempDir())
	fake := &fakeMachine{rtID: "rt-fake"}
	b := &fakeBrowser{resultText: "Order confirmed: ord_781"}
	// run exits the process on failure paths — test the suite-level lifecycle
	// through serveApp + two runSuite passes instead, mirroring run()'s shape
	if err := serveApp(fake, "buggy"); err != nil {
		t.Fatalf("serveApp: %v", err)
	}
	id, err := b.open(fake.id(), true)
	if err != nil {
		t.Fatal(err)
	}
	buggyPass, _ := runSuite(b, fake.id(), id)
	if buggyPass {
		t.Fatal("buggy build must fail the check")
	}
	if err := serveApp(fake, "fixed"); err != nil {
		t.Fatalf("serveApp fixed: %v", err)
	}
	b.resultText = "Rejected: email required"
	fixedPass, _ := runSuite(b, fake.id(), id)
	if !fixedPass {
		t.Fatal("fixed build must pass the check")
	}
	b.close(fake.id(), id)
	fake.kill()
	if !fake.killed || len(b.closed) != 1 {
		t.Fatal("cleanup incomplete")
	}
}
