// Coding agents as a service — Go port.
//
// Concurrent tasks, isolated sandboxes, verified artifacts — implement,
// self-test, ship.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sync"
)

//go:embed worker.py
var workerSource string

type codingTask struct {
	id       string
	artifact string
	lines    int
}

var tasks = []codingTask{
	{id: "fizzbuzz", artifact: "fizzbuzz.py", lines: 5},
	{id: "stats", artifact: "stats.py", lines: 4},
	{id: "slugify", artifact: "slugify.py", lines: 3},
}

type taskResult struct {
	Task     string `json:"task"`
	Artifact string `json:"artifact"`
	Lines    int    `json:"lines"`
	SelfTest bool   `json:"self_test"`
}

// runCodingTask executes one coding-agent task in its own sandbox —
// implement, self-test, ship.
func runCodingTask(m machine, task codingTask) (taskResult, error) {
	if err := m.writeFile("/workspace/worker.py", workerSource); err != nil {
		return taskResult{}, fmt.Errorf("write worker: %w", err)
	}
	run, err := m.runCmd("python3", []string{"/workspace/worker.py", task.id}, 30)
	if err != nil {
		return taskResult{}, err
	}
	if !run.success {
		return taskResult{}, fmt.Errorf("task %s failed: %s", task.id, truncate(run.stderr, 150))
	}
	var result taskResult
	if err := json.Unmarshal([]byte(run.stdout), &result); err != nil {
		return taskResult{}, fmt.Errorf("parse result: %w", err)
	}
	return result, nil
}

func verdict(results map[string]taskResult) bool {
	for _, t := range tasks {
		r, ok := results[t.id]
		if !ok || r.Artifact != t.artifact || r.Lines != t.lines || !r.SelfTest {
			return false
		}
	}
	return true
}

func runAll(machines []machine) (map[string]taskResult, error) {
	results := map[string]taskResult{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	errs := make([]error, len(machines))
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			r, err := runCodingTask(m, tasks[i])
			if err != nil {
				errs[i] = err
				return
			}
			mu.Lock()
			results[tasks[i].id] = r
			mu.Unlock()
		}(i, m)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return results, nil
}

func renderReport(results map[string]taskResult, wallSeconds float64) string {
	out := "coding agents as a service — concurrent tasks, isolated sandboxes, verified artifacts\n"
	out += fmt.Sprintf("concurrent tasks: %d — each in its own sandbox\n", len(results))
	for _, t := range tasks {
		r := results[t.id]
		status := "passed"
		if !r.SelfTest {
			status = "FAILED"
		}
		out += fmt.Sprintf("  %s: %s (%d lines) · self-test %s\n", t.id, r.Artifact, r.Lines, status)
	}
	if verdict(results) {
		out += "correctness: EXACT — every artifact correct, every self-test passed\n"
	} else {
		out += "correctness: MISMATCH\n"
	}
	out += fmt.Sprintf("wall-clock: %.1fs", wallSeconds)
	return out
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
