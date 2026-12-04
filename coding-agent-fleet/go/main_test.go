package main

import (
	"strings"
	"testing"
)

// Faithful fake: writes land in a tree, the agent step genuinely edits it,
// pytest genuinely evaluates the tree's state.
type fakeMachine struct {
	tree map[string]string
	log  *[]string
	rid  string
}

func (f *fakeMachine) id() string { return f.rid }

func (f *fakeMachine) writeFile(path, content string) error {
	f.tree[path] = content
	*f.log = append(*f.log, f.rid+":write")
	return nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "mkdir"):
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "pip"):
		*f.log = append(*f.log, f.rid+":pip")
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "agent.py"):
		for k, v := range f.tree {
			if strings.HasSuffix(k, "calc.py") {
				f.tree[k] = strings.Replace(v, "return a * b + 1", "return a * b", 1)
			}
		}
		*f.log = append(*f.log, f.rid+":agent")
		return cmdResult{success: true, stdout: "agent applied 1 edit\n"}, nil
	case strings.Contains(joined, "pytest"):
		green := false
		for k, v := range f.tree {
			if strings.HasSuffix(k, "calc.py") && strings.Contains(v, "return a * b\n") {
				green = true
			}
		}
		*f.log = append(*f.log, f.rid+":pytest")
		if green {
			return cmdResult{success: true, stdout: "2 passed", exitCode: 0}, nil
		}
		return cmdResult{success: true, stdout: "1 failed", exitCode: 1}, nil
	case strings.Contains(joined, "cat "):
		for k, v := range f.tree {
			if strings.HasSuffix(k, "calc.py") {
				return cmdResult{success: true, stdout: v}, nil
			}
		}
		return cmdResult{success: true}, nil
	}
	return cmdResult{success: true}, nil
}

func (f *fakeMachine) kill() error {
	*f.log = append(*f.log, f.rid+":kill")
	return nil
}

func fakeFactory(log *[]string) (func() (machine, error), func() int) {
	n := 0
	return func() (machine, error) {
		n++
		return &fakeMachine{tree: map[string]string{}, log: log, rid: "rt"}, nil
	}, func() int { return n }
}

func countKills(log []string) int {
	n := 0
	for _, l := range log {
		if strings.HasSuffix(l, ":kill") {
			n++
		}
	}
	return n
}

func TestParseArgs(t *testing.T) {
	if n, err := parseArgs(nil); err != nil || n != 3 {
		t.Fatalf("default: got %d %v", n, err)
	}
	if n, err := parseArgs([]string{"--tickets", "7"}); err != nil || n != 7 {
		t.Fatalf("explicit: got %d %v", n, err)
	}
	for _, bad := range []string{"--tickets", "0"} {
		_ = bad
	}
	if _, err := parseArgs([]string{"--tickets", "0"}); err == nil {
		t.Fatal("expected rejection of 0")
	}
	if _, err := parseArgs([]string{"--tickets", "99"}); err == nil {
		t.Fatal("expected rejection of 99")
	}
}

func TestInjectDefect(t *testing.T) {
	broken, err := injectDefect(repoFiles["calc.py"])
	if err != nil || !strings.Contains(broken, "return a * b + 1") {
		t.Fatalf("defect not injected: %v", err)
	}
	if _, err := injectDefect("def nothing(): pass"); err == nil {
		t.Fatal("expected anchor-missing error")
	}
}

func TestDiffLines(t *testing.T) {
	patch := diffLines("def mul(a, b):\n    return a * b + 1\n", "def mul(a, b):\n    return a * b\n", "calc.py")
	if !strings.Contains(patch, "-    return a * b + 1") || !strings.Contains(patch, "+    return a * b") {
		t.Fatalf("not a real diff:\n%s", patch)
	}
	if strings.Contains(diffLines("same\n", "same\n", "x"), "+same") {
		t.Fatal("identical input must produce no additions")
	}
}

func TestWorkTicket(t *testing.T) {
	log := []string{}
	m := &fakeMachine{tree: map[string]string{}, log: &log, rid: "rt-1"}
	r, err := workTicket(m, 0)
	if err != nil {
		t.Fatalf("workTicket: %v", err)
	}
	if !r.testsPassed {
		t.Fatal("suite must be green after the agent's repair")
	}
	if !strings.Contains(r.patch, "-    return a * b + 1") {
		t.Fatalf("patch missing the defect line:\n%s", r.patch)
	}
}

func TestRunFleet(t *testing.T) {
	log := []string{}
	create, count := fakeFactory(&log)
	results, err := runFleet(create, 4)
	if err != nil {
		t.Fatalf("runFleet: %v", err)
	}
	if len(results) != 4 || count() != 4 {
		t.Fatalf("expected 4 machines/4 results, got %d/%d", count(), len(results))
	}
	for _, r := range results {
		if !r.testsPassed {
			t.Fatal("all tickets must pass")
		}
	}
	if countKills(log) != 4 {
		t.Fatalf("expected 4 kills, got %d", countKills(log))
	}
}

func TestRunSequential(t *testing.T) {
	log := []string{}
	create, _ := fakeFactory(&log)
	results, err := runSequential(create, 3)
	if err != nil {
		t.Fatalf("runSequential: %v", err)
	}
	if len(results) != 3 {
		t.Fatalf("expected 3 results, got %d", len(results))
	}
	if countKills(log) != 3 {
		t.Fatalf("expected 3 kills, got %d", countKills(log))
	}
}

func TestRenderReport(t *testing.T) {
	mk := func(s float64) ticketResult { return ticketResult{testsPassed: true, seconds: s} }
	seq := []ticketResult{mk(10), mk(10), mk(10)}
	out := renderReport(seq, seq)
	if !strings.Contains(out, "30.0s total work") || !strings.Contains(out, "10.0s wall clock") || !strings.Contains(out, "3.0x") {
		t.Fatalf("dishonest report:\n%s", out)
	}
}
