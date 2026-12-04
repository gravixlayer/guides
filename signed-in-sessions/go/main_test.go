package main

import (
	"strings"
	"testing"
)

func TestPortalIsRealTokenAuth(t *testing.T) {
	for _, want := range []string{"SESSIONS", "Set-Cookie", "correct-horse", "login required"} {
		if !strings.Contains(portalFixture, want) {
			t.Fatalf("fixture missing %q", want)
		}
	}
}

type fakeMachine struct {
	log   *[]string
	token string
	user  string
}

func (f *fakeMachine) id() string                  { return "fake" }
func (f *fakeMachine) writeFile(p, c string) error { return nil }
func (f *fakeMachine) ip() string { return "127.0.0.1" }

func (f *fakeMachine) kill() error                 { return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int, background bool) (cmdResult, error) {
	return cmdResult{success: true}, nil
}
func (f *fakeMachine) browserOpen() (string, error) { return "b1", nil }
func (f *fakeMachine) browserNavigate(b, url string) error {
	*f.log = append(*f.log, "nav:"+url)
	return nil
}
func (f *fakeMachine) browserFill(b string, target elementTarget, text string) error {
	*f.log = append(*f.log, "fill:"+target.value)
	return nil
}
func (f *fakeMachine) browserClick(b string, target elementTarget) error {
	*f.log = append(*f.log, "click:"+target.value)
	return nil
}
func (f *fakeMachine) browserEvaluate(b, expr string) (any, error) {
	if expr == "document.cookie" {
		return map[string]any{"value": "session=" + f.token}, nil
	}
	if strings.HasPrefix(expr, "document.cookie =") {
		*f.log = append(*f.log, "inject:"+expr)
		return map[string]any{"value": ""}, nil
	}
	return map[string]any{"value": `{"user":"` + f.user + `","balance":"balance: $48,210.55"}`}, nil
}
func (f *fakeMachine) browserClose(b string) error { return nil }

func TestSignInCapturesTokenViaRealForm(t *testing.T) {
	log := []string{}
	token, err := signInAndCaptureToken(&fakeMachine{log: &log, token: "abcdef1234567890"})
	if err != nil {
		t.Fatal(err)
	}
	if token != "abcdef1234567890" {
		t.Fatalf("token wrong: %s", token)
	}
	joined := strings.Join(log, " ")
	if !strings.Contains(joined, "fill:#user") || !strings.Contains(joined, "click:#signin") {
		t.Fatal("sign-in must drive the real form")
	}
}

func TestSignInThrowsWithoutToken(t *testing.T) {
	log := []string{}
	m := &fakeMachine{log: &log, token: ""}
	// no cookie ever materializes — empty token means regex never matches
	if _, err := signInAndCaptureToken(m); err == nil {
		t.Fatal("missing token must error")
	}
}

func TestWorkerInjectsAndNeverLogsIn(t *testing.T) {
	log := []string{}
	result, err := workerAccessesAccount(&fakeMachine{log: &log, user: "ops@example.com"}, "tok123", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if result.user != "ops@example.com" {
		t.Fatalf("user wrong: %s", result.user)
	}
	injected := false
	for _, l := range log {
		if strings.HasPrefix(l, "inject:") && strings.Contains(l, "session=tok123") {
			injected = true
		}
		if strings.HasPrefix(l, "fill:") {
			t.Fatal("worker must never touch the login form")
		}
	}
	if !injected {
		t.Fatal("token never injected")
	}
}

func TestFanOutParallel(t *testing.T) {
	l1, l2 := []string{}, []string{}
	workers := []machine{
		&fakeMachine{log: &l1, user: "ops@example.com"},
		&fakeMachine{log: &l2, user: "ops@example.com"},
	}
	results, err := fanOut(workers, "tok", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 {
		t.Fatalf("want 2 worker results, got %d", len(results))
	}
}

func TestRenderReportTruncatesToken(t *testing.T) {
	out := renderReport("abcdef1234567890", []workerResult{{user: "ops@example.com", balance: "b"}}, 41.5)
	if !strings.Contains(out, "sign-in events: 1") {
		t.Fatal(out)
	}
	if strings.Contains(out, "abcdef1234567890") {
		t.Fatal("full token must never appear in output")
	}
	if !strings.Contains(out, "abcdef12") {
		t.Fatal("truncated token should appear")
	}
}
