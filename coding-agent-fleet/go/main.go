// A fleet of coding agents on real repos — one ticket per machine, patches
// and test verdicts back as artifacts. Same guide as typescript/ and python/.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret. The reference
// agent is deterministic so the whole loop verifies without a model key;
// production swaps in claude/codex headless at the plug point.
package main

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

var repoFiles = map[string]string{
	"calc.py":          "def add(a, b):\n    return a + b\n\ndef mul(a, b):\n    return a * b\n",
	"test_calc.py":     "from calc import add, mul\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_mul():\n    assert mul(4, 5) == 20\n",
	"requirements.txt": "pytest==8.3.4\n",
}

const agentScript = `import re, sys
src = open("calc.py").read()
fixed = src.replace("return a * b + 1", "return a * b")
if fixed == src:
    sys.exit("agent found nothing to fix")
open("calc.py", "w").write(fixed)
print("agent applied 1 edit")
`

func parseArgs(argv []string) (int, error) {
	n := 3
	for i, a := range argv {
		if a == "--tickets" && i+1 < len(argv) {
			fmt.Sscanf(argv[i+1], "%d", &n)
		}
	}
	if n < 1 || n > 20 {
		return 0, fmt.Errorf("invalid --tickets (1-20)")
	}
	return n, nil
}

func injectDefect(source string) (string, error) {
	broken := strings.Replace(source, "return a * b", "return a * b + 1", 1)
	if broken == source {
		return "", fmt.Errorf("defect anchor missing — the fixture drifted")
	}
	return broken, nil
}

func agentCommand() (string, []string) {
	return "sh", []string{"-c", "cd /workspace/repo && python3 /workspace/agent.py"}
}

// diffLines produces a real line diff from before/after state — never assembled.
func diffLines(before, after, path string) string {
	b := strings.Split(before, "\n")
	a := strings.Split(after, "\n")
	out := []string{fmt.Sprintf("--- a/%s", path), fmt.Sprintf("+++ b/%s", path), "@@"}
	max := len(b)
	if len(a) > max {
		max = len(a)
	}
	for i := 0; i < max; i++ {
		var bl, al *string
		if i < len(b) {
			bl = &b[i]
		}
		if i < len(a) {
			al = &a[i]
		}
		if bl != nil && al != nil && *bl == *al {
			continue
		}
		if bl != nil {
			out = append(out, "-"+*bl)
		}
		if al != nil {
			out = append(out, "+"+*al)
		}
	}
	return strings.Join(out, "\n") + "\n"
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type ticketResult struct {
	ticket      int
	patch       string
	testsPassed bool
	seconds     float64
}

func checked(r cmdResult, what string) error {
	if !r.success {
		return fmt.Errorf("%s failed (exit %d): %s", what, r.exitCode, tail(r.stderr, 300))
	}
	return nil
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// workTicket runs one machine's full assignment: plant the broken tree, the
// agent works, the suite decides, the diff comes back. The caller destroys
// the machine.
func workTicket(m machine, ticket int) (ticketResult, error) {
	started := time.Now()
	dir := "/workspace/repo"
	if _, err := m.runCmd("sh", []string{"-c", "mkdir -p " + dir}, 15); err != nil {
		return ticketResult{}, err
	}
	broken, err := injectDefect(repoFiles["calc.py"])
	if err != nil {
		return ticketResult{}, err
	}
	names := make([]string, 0, len(repoFiles))
	for name := range repoFiles {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		body := repoFiles[name]
		if name == "calc.py" {
			body = broken
		}
		if err := m.writeFile(dir+"/"+name, body); err != nil {
			return ticketResult{}, err
		}
	}
	if err := m.writeFile("/workspace/agent.py", agentScript); err != nil {
		return ticketResult{}, err
	}
	r, err := m.runCmd("python3", []string{"-m", "pip", "install", "--quiet", "-r", dir + "/requirements.txt"}, 300)
	if err != nil {
		return ticketResult{}, err
	}
	if err := checked(r, "dependency install"); err != nil {
		return ticketResult{}, err
	}
	cmd, args := agentCommand()
	r, err = m.runCmd(cmd, args, 120)
	if err != nil {
		return ticketResult{}, err
	}
	if err := checked(r, fmt.Sprintf("agent on ticket %d", ticket)); err != nil {
		return ticketResult{}, err
	}
	tests, err := m.runCmd("python3", []string{"-m", "pytest", "-q", dir + "/test_calc.py"}, 120)
	if err != nil {
		return ticketResult{}, err
	}
	fixed, err := m.runCmd("sh", []string{"-c", "cat " + dir + "/calc.py"}, 15)
	if err != nil {
		return ticketResult{}, err
	}
	if !strings.Contains(fixed.stdout, "return a * b\n") {
		return ticketResult{}, fmt.Errorf("agent edit missing in final tree")
	}
	return ticketResult{
		ticket:      ticket,
		patch:       diffLines(broken, fixed.stdout, "calc.py"),
		testsPassed: tests.exitCode == 0,
		seconds:     time.Since(started).Seconds(),
	}, nil
}

func killQuietly(m machine) {
	if err := m.kill(); err != nil {
		fmt.Printf("cleanup failure %s: %v\n", m.id(), err)
	}
}

// runFleet: one ticket per machine, all in parallel, all destroyed.
func runFleet(create func() (machine, error), tickets int) ([]ticketResult, error) {
	machines := make([]machine, tickets)
	for i := range machines {
		m, err := create()
		if err != nil {
			for j := 0; j < i; j++ {
				killQuietly(machines[j])
			}
			return nil, err
		}
		machines[i] = m
	}
	defer func() {
		for _, m := range machines {
			killQuietly(m)
		}
	}()
	results := make([]ticketResult, tickets)
	errs := make([]error, tickets)
	var wg sync.WaitGroup
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			r, err := workTicket(m, i)
			results[i] = r
			errs[i] = err
		}(i, m)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return results, err
		}
	}
	return results, nil
}

func runSequential(create func() (machine, error), tickets int) ([]ticketResult, error) {
	out := make([]ticketResult, 0, tickets)
	for t := 0; t < tickets; t++ {
		m, err := create()
		if err != nil {
			return out, err
		}
		r, werr := workTicket(m, t)
		killQuietly(m)
		if werr != nil {
			return out, werr
		}
		out = append(out, r)
	}
	return out, nil
}

func renderReport(seq, fleet []ticketResult) string {
	total := 0.0
	sp := 0
	for _, r := range seq {
		total += r.seconds
		if r.testsPassed {
			sp++
		}
	}
	wall := 0.0
	fp := 0
	for _, r := range fleet {
		if r.seconds > wall {
			wall = r.seconds
		}
		if r.testsPassed {
			fp++
		}
	}
	return strings.Join([]string{
		fmt.Sprintf("tickets: %d, all machines destroyed in every run", len(seq)),
		fmt.Sprintf("sequential: %.1fs total work, %d/%d tickets green", total, sp, len(seq)),
		fmt.Sprintf("fleet:       %.1fs wall clock (slowest machine), %d/%d tickets green", wall, fp, len(fleet)),
		fmt.Sprintf("speedup:     %.1fx wall-clock from fleet parallelism", total/wall),
	}, "\n")
}
