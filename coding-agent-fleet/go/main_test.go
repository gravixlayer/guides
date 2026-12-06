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

func calcKey(tree map[string]string) string {
	for k := range tree {
		if strings.HasSuffix(k, "/calc.py") {
			return k
		}
	}
	return ""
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
		if k := calcKey(f.tree); k != "" {
			f.tree[k] = strings.Replace(f.tree[k], "return a * b + 1", "return a * b", 1)
		}
		*f.log = append(*f.log, f.rid+":agent")
		return cmdResult{success: true, stdout: "agent applied 1 edit\n"}, nil
	case strings.Contains(joined, "pytest"):
		green := false
		if k := calcKey(f.tree); k != "" && strings.Contains(f.tree[k], "return a * b\n") {
			green = true
		}
		*f.log = append(*f.log, f.rid+":pytest")
		if green {
			return cmdResult{success: true, stdout: "2 passed", exitCode: 0}, nil
		}
		return cmdResult{success: true, stdout: "1 failed", exitCode: 1}, nil
	case strings.Contains(joined, "cat "):
		if k := calcKey(f.tree); k != "" {
			return cmdResult{success: true, stdout: f.tree[k]}, nil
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

// fakeFleetClient implements the fork contract faithfully: children start as
// byte-identical copies of the base tree — green across the fleet is itself
// the fork fidelity proof.
type fakeFleetClient struct {
	log     *[]string
	creates int
	n       int
}

func (c *fakeFleetClient) create() (machine, error) {
	c.creates++
	c.n++
	return &fakeMachine{tree: map[string]string{}, log: c.log, rid: "rt-" + itoa(c.n)}, nil
}

func (c *fakeFleetClient) fork(base machine, count int) ([]machine, error) {
	parent := base.(*fakeMachine)
	children := make([]machine, 0, count)
	for i := 0; i < count; i++ {
		c.n++
		child := &fakeMachine{tree: map[string]string{}, log: c.log, rid: "rt-" + itoa(c.n)}
		for k, v := range parent.tree {
			child.tree[k] = v
		}
		children = append(children, child)
	}
	*c.log = append(*c.log, base.id()+":fork")
	return children, nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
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
	client := &fakeFleetClient{log: &log}
	results, err := runFleet(client, 4)
	if err != nil {
		t.Fatalf("runFleet: %v", err)
	}
	if len(results) != 4 {
		t.Fatalf("expected 4 results, got %d", len(results))
	}
	if client.creates != 1 {
		t.Fatalf("fleet must create ONE base and fork the rest, got %d creates", client.creates)
	}
	pips := 0
	forks := 0
	agents := 0
	for _, l := range log {
		if strings.HasSuffix(l, ":pip") {
			pips++
		}
		if strings.HasSuffix(l, ":fork") {
			forks++
		}
		if strings.HasSuffix(l, ":agent") {
			agents++
		}
	}
	if pips != 1 {
		t.Fatalf("install cost must be paid exactly once, got %d", pips)
	}
	if forks != 1 {
		t.Fatalf("expected exactly one fork fan-out, got %d", forks)
	}
	if agents != 4 {
		t.Fatalf("every worker must really work, got %d agent runs", agents)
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
