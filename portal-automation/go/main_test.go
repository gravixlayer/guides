package main

import (
	"strings"
	"testing"
)

func TestParseArgs(t *testing.T) {
	if n, _ := parseArgs(nil); n != 3 {
		t.Fatalf("default 3, got %d", n)
	}
	if _, err := parseArgs([]string{"--portals", "9"}); err == nil {
		t.Fatal("over-capacity must reject")
	}
}

func TestFixtureIsStatefulMultistep(t *testing.T) {
	html := portalFixture("meridian", 8080)
	for _, want := range []string{"do_GET", "do_POST", "/claims/submit", "correct-horse", "SESSIONS", "confirmation-number", `"meridian"`, "8080"} {
		if !strings.Contains(html, want) {
			t.Fatalf("fixture missing %q", want)
		}
	}
}

type fakeMachine struct {
	log          *[]string
	confirmation string
}

func (f *fakeMachine) id() string                  { return "fake" }
func (f *fakeMachine) writeFile(p, c string) error { return nil }
func (f *fakeMachine) kill() error                 { return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int, background bool) (cmdResult, error) {
	return cmdResult{success: true}, nil
}
func (f *fakeMachine) browserOpen() (string, error) {
	*f.log = append(*f.log, "browser:open")
	return "b1", nil
}
func (f *fakeMachine) browserNavigate(b, url string) error {
	*f.log = append(*f.log, "nav:"+url)
	return nil
}
func (f *fakeMachine) browserFill(b string, target elementTarget, text string) error {
	*f.log = append(*f.log, "fill:"+target.value+"="+text)
	return nil
}
func (f *fakeMachine) browserClick(b string, target elementTarget) error {
	*f.log = append(*f.log, "click:"+target.value)
	return nil
}
func (f *fakeMachine) browserEvaluate(b, expr string) (any, error) {
	return map[string]any{"value": f.confirmation}, nil
}
func (f *fakeMachine) browserClose(b string) error { return nil }

func TestFileClaimFlowOrder(t *testing.T) {
	log := []string{}
	claim, err := fileClaim(&fakeMachine{log: &log, confirmation: "ABC123"}, "meridian", 8080)
	if err != nil {
		t.Fatal(err)
	}
	if claim.confirmation != "ABC123" {
		t.Fatalf("confirmation not unwrapped from envelope: %q", claim.confirmation)
	}
	fills := []string{}
	signinIdx, fileIdx := -1, -1
	for i, l := range log {
		if strings.HasPrefix(l, "fill:") {
			fills = append(fills, l)
		}
		if l == "click:#signin" {
			signinIdx = i
		}
		if l == "click:#file-claim" {
			fileIdx = i
		}
	}
	if len(fills) < 2 || fills[0] != "fill:#user=adjuster" || fills[1] != "fill:#password=correct-horse" {
		t.Fatalf("sign-in fills wrong: %v", fills)
	}
	if signinIdx < 0 || fileIdx < 0 || signinIdx >= fileIdx {
		t.Fatal("sign-in must precede filing")
	}
}

func TestFileClaimRequiresConfirmation(t *testing.T) {
	log := []string{}
	if _, err := fileClaim(&fakeMachine{log: &log, confirmation: ""}, "aegis", 8081); err == nil {
		t.Fatal("empty confirmation must fail")
	}
}

func TestExtractTextUnwrapsEnvelopes(t *testing.T) {
	if extractText("x") != "x" {
		t.Fatal("bare string")
	}
	if extractText(map[string]any{"value": " y "}) != "y" {
		t.Fatal("value envelope")
	}
	if extractText(map[string]any{"result": map[string]any{"value": "z"}}) != "z" {
		t.Fatal("nested envelope")
	}
	if extractText(42) != "" {
		t.Fatal("non-string must be empty")
	}
}

func TestRunPortalsParallel(t *testing.T) {
	l1, l2 := []string{}, []string{}
	machines := []machine{&fakeMachine{log: &l1, confirmation: "C1"}, &fakeMachine{log: &l2, confirmation: "C2"}}
	claims, err := runPortals(machines)
	if err != nil {
		t.Fatal(err)
	}
	if len(claims) != 2 {
		t.Fatalf("want 2 claims, got %d", len(claims))
	}
}

func TestRenderReport(t *testing.T) {
	out := renderReport([]filedClaim{{carrier: "meridian", confirmation: "X1", wallSeconds: 8}}, 9.1)
	if !strings.Contains(out, "meridian: confirmation X1") || !strings.Contains(out, "in the time of one") {
		t.Fatal(out)
	}
}
