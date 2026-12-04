package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestParseArgsDefaults(t *testing.T) {
	a := parseArgs([]string{"--demo"})
	if !a.demo || a.cmd != "python -m pytest -q" {
		t.Fatalf("defaults wrong: %+v", a)
	}
}

func TestValidateRepo(t *testing.T) {
	if err := validateRepo("https://github.com/pallets/itsdangerous.git"); err != nil {
		t.Fatal(err)
	}
	if err := validateRepo("git@github.com:pallets/itsdangerous.git"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"-oevil", "https://x.com/repo.git; rm -rf /", "ftp://x"} {
		if err := validateRepo(bad); err == nil {
			t.Fatalf("expected rejection: %s", bad)
		}
	}
}

func TestValidateRef(t *testing.T) {
	if err := validateRef("672971d66a2ef9f85151e53283113f33d642dabd"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"--upload-pack=x", "../escape", "-o"} {
		if err := validateRef(bad); err == nil {
			t.Fatalf("expected rejection: %s", bad)
		}
	}
}

type fakeSandbox struct {
	testExit int
	calls    []string
	killed   bool
}

func (f *fakeSandbox) RuntimeID() string { return "fake-rt" }
func (f *fakeSandbox) WriteFile(path, content string) error {
	f.calls = append(f.calls, "write:"+path)
	return nil
}
func (f *fakeSandbox) RunCommand(command string, timeout int, workingDir string, args ...string) (string, string, int, error) {
	joined := strings.Join(args, " ")
	f.calls = append(f.calls, "cmd:"+joined)
	if strings.Contains(joined, "pytest") {
		return "2 passed\n", "", f.testExit, nil
	}
	return "ok", "", 0, nil
}
func (f *fakeSandbox) Kill() error { f.killed = true; return nil }

func TestRunDemoGreenReturnsZeroAndKills(t *testing.T) {
	sb := &fakeSandbox{testExit: 0}
	if code := run(sb, parseArgs([]string{"--demo"})); code != 0 {
		t.Fatalf("expected 0, got %d", code)
	}
	if !sb.killed {
		t.Fatal("machine must be destroyed")
	}
	writes := 0
	for _, c := range sb.calls {
		if strings.HasPrefix(c, "write:") {
			writes++
		}
	}
	if writes != len(demoProject) {
		t.Fatalf("expected %d writes, got %d", len(demoProject), writes)
	}
}

func TestRunFailingSuiteReturnsSuiteExit(t *testing.T) {
	sb := &fakeSandbox{testExit: 5}
	if code := run(sb, parseArgs([]string{"--demo"})); code != 5 {
		t.Fatalf("expected 5, got %d", code)
	}
}

type brokenSandbox struct{ fakeSandbox }

func (b *brokenSandbox) RunCommand(command string, timeout int, workingDir string, args ...string) (string, string, int, error) {
	return "", "boom", 1, fmt.Errorf("pip exploded")
}

func TestRunKillsEvenWhenPrepareFails(t *testing.T) {
	sb := &brokenSandbox{}
	run(sb, parseArgs([]string{"--demo"}))
	if !sb.killed {
		t.Fatal("kill must happen even on failure")
	}
}
