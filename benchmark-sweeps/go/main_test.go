package main

import (
	"fmt"
	"strings"
	"testing"
)

type fakeMachine struct {
	log     *[]string
	rid     string
	envHash string
	files   map[string]string
}

func (f *fakeMachine) id() string { return f.rid }

func (f *fakeMachine) writeFile(path, content string) error {
	f.files[path] = content
	return nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "sha256sum"):
		return cmdResult{success: true, stdout: f.envHash + "\n"}, nil
	case strings.Contains(joined, "solver.py"):
		*f.log = append(*f.log, f.rid+":solve")
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "scorer.py"):
		*f.log = append(*f.log, f.rid+":score")
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "scores.json"):
		return cmdResult{success: true, stdout: `[{"id":"t","score":1.0}]`}, nil
	}
	return cmdResult{success: true}, nil
}

func (f *fakeMachine) kill() error {
	*f.log = append(*f.log, f.rid+":kill")
	return nil
}

func TestParseArgs(t *testing.T) {
	tasks, lanes, err := parseArgs(nil)
	if err != nil || tasks != 12 || lanes != 4 {
		t.Fatalf("defaults: %d %d %v", tasks, lanes, err)
	}
	tasks, lanes, err = parseArgs([]string{"--tasks", "24", "--lanes", "6"})
	if err != nil || tasks != 24 || lanes != 6 {
		t.Fatalf("explicit: %d %d %v", tasks, lanes, err)
	}
	if _, _, err := parseArgs([]string{"--tasks", "0"}); err == nil {
		t.Fatal("expected tasks rejection")
	}
	if _, _, err := parseArgs([]string{"--lanes", "99"}); err == nil {
		t.Fatal("expected lanes rejection")
	}
}

func TestTaskSuite(t *testing.T) {
	tasks := taskSuite(5)
	if len(tasks) != 5 {
		t.Fatal("suite length")
	}
	for _, tk := range tasks {
		var a, b, c int
		if n, _ := fmt.Sscanf(tk.Prompt, "%d * %d + %d", &a, &b, &c); n != 3 {
			t.Fatalf("prompt shape: %q", tk.Prompt)
		}
		if a*b+c != tk.Answer {
			t.Fatalf("wrong answer in %s", tk.ID)
		}
	}
}

func TestShardTasks(t *testing.T) {
	tasks := taskSuite(7)
	shards := shardTasks(tasks, 3)
	if len(shards) != 3 {
		t.Fatalf("expected 3 shards, got %d", len(shards))
	}
	total := 0
	for _, s := range shards {
		total += len(s)
	}
	if total != 7 {
		t.Fatalf("lossy shard: %d", total)
	}
	if len(shardTasks(tasks[:1], 5)) != 1 {
		t.Fatal("never more lanes than tasks")
	}
}

func TestRunSweepAttributionAndTeardown(t *testing.T) {
	log := []string{}
	base := &fakeMachine{log: &log, rid: "base", envHash: "aaaa1111", files: map[string]string{}}
	fork := func(rid string, count int) ([]machine, error) {
		out := make([]machine, count)
		for i := range out {
			out[i] = &fakeMachine{log: &log, rid: rid, envHash: "aaaa1111", files: map[string]string{}}
		}
		return out, nil
	}
	r, err := runSweep(fork, base, taskSuite(4), 2)
	if err != nil {
		t.Fatalf("runSweep: %v", err)
	}
	hashes := map[string]bool{}
	for _, h := range r.envHashes {
		hashes[h] = true
	}
	if len(hashes) != 1 {
		t.Fatalf("attribution broken in test harness itself: %v", r.envHashes)
	}
	kills := 0
	for _, l := range log {
		if strings.HasSuffix(l, ":kill") {
			kills++
		}
	}
	if kills != 2 {
		t.Fatalf("expected 2 kills, got %d", kills)
	}
}

func TestRenderReport(t *testing.T) {
	good := renderReport(sweepResult{scores: []scored{{ID: "t", Score: 1}}, envHashes: []string{"x", "x"}, wallSeconds: 4}, 8, 1)
	if !strings.Contains(good, "IDENTICAL — attribution holds") {
		t.Fatalf("missing attribution proof:\n%s", good)
	}
	bad := renderReport(sweepResult{scores: []scored{{ID: "t", Score: 1}}, envHashes: []string{"x", "y"}, wallSeconds: 4}, 8, 1)
	if !strings.Contains(bad, "ATTRIBUTION BROKEN") {
		t.Fatalf("attribution breach not flagged:\n%s", bad)
	}
}
