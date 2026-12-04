// Benchmark sweeps: scored runs from fork-identical environments. Every
// attempt boots from byte-identical state so scores attribute to the solver.
// Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
)

const solverScript = `import json, sys
tasks = json.load(open(sys.argv[1]))
out = []
for t in tasks:
    a, op, b, *_ = t["prompt"].split()
    val = int(a) * int(b) + int(t["prompt"].split("+")[1]) if "+" in t["prompt"] else 0
    if int(a) * int(b) > 1000:
        val += 1  # the solver's systematic error — a fixed-skill policy
    out.append({"id": t["id"], "submission": val, "answer": t["answer"]})
json.dump(out, open(sys.argv[2], "w"))
`

const scorerScript = `import json, sys
subs = json.load(open(sys.argv[1]))
scored = [{"id": s["id"], "score": 1.0 if s["submission"] == s["answer"] else 0.0} for s in subs]
json.dump(scored, open(sys.argv[2], "w"))
print(json.dumps({"scored": len(scored), "points": sum(s["score"] for s in scored)}))
`

func parseArgs(argv []string) (tasks, lanes int, err error) {
	tasks, lanes = 12, 4
	for i, a := range argv {
		if i+1 >= len(argv) {
			continue
		}
		switch a {
		case "--tasks":
			fmt.Sscanf(argv[i+1], "%d", &tasks)
		case "--lanes":
			fmt.Sscanf(argv[i+1], "%d", &lanes)
		}
	}
	if tasks < 1 || tasks > 200 {
		return 0, 0, fmt.Errorf("invalid --tasks (1-200)")
	}
	if lanes < 1 || lanes > 20 {
		return 0, 0, fmt.Errorf("invalid --lanes (1-20)")
	}
	return tasks, lanes, nil
}

type task struct {
	ID     string `json:"id"`
	Prompt string `json:"prompt"`
	Answer int    `json:"answer"`
}

func taskSuite(n int) []task {
	out := make([]task, n)
	for i := range out {
		a, b := 17+i, 31+i
		out[i] = task{ID: fmt.Sprintf("arith-%03d", i), Prompt: fmt.Sprintf("%d * %d + %d", a, b, i), Answer: a*b + i}
	}
	return out
}

func shardTasks(tasks []task, lanes int) [][]task {
	n := lanes
	if len(tasks) < n {
		n = len(tasks)
	}
	if n < 1 {
		n = 1
	}
	shards := make([][]task, n)
	for i, t := range tasks {
		shards[i%n] = append(shards[i%n], t)
	}
	return shards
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

func prepareBase(base machine) error {
	if _, err := base.runCmd("sh", []string{"-c", "mkdir -p /workspace/bench"}, 15); err != nil {
		return err
	}
	for name, content := range map[string]string{"solver.py": solverScript, "scorer.py": scorerScript, "version.txt": "benchmark-harness-1.0\n"} {
		if err := base.writeFile("/workspace/bench/"+name, content); err != nil {
			return err
		}
	}
	return nil
}

type laneResult struct {
	Scores  []scored `json:"scores"`
	EnvHash string   `json:"env_hash"`
}

type scored struct {
	ID    string  `json:"id"`
	Score float64 `json:"score"`
}

// runLane fingerprints the environment BEFORE any work, solves, scores.
func runLane(lane machine, tasks []task) (laneResult, error) {
	env, err := lane.runCmd("sh", []string{"-c", "ls /workspace/bench | grep -v shard | sort | xargs -I{} sh -c 'cat /workspace/bench/{}' | sha256sum | cut -c1-16"}, 15)
	if err != nil {
		return laneResult{}, err
	}
	envHash := strings.TrimSpace(env.stdout)
	if envHash == "" {
		return laneResult{}, fmt.Errorf("environment fingerprint failed in %s", lane.id())
	}
	shardJSON, err := json.Marshal(tasks)
	if err != nil {
		return laneResult{}, err
	}
	if err := lane.writeFile("/workspace/bench/shard.json", string(shardJSON)); err != nil {
		return laneResult{}, err
	}
	solve, err := lane.runCmd("python3", []string{"/workspace/bench/solver.py", "/workspace/bench/shard.json", "/workspace/bench/submissions.json"}, 120)
	if err != nil {
		return laneResult{}, err
	}
	if !solve.success {
		return laneResult{}, fmt.Errorf("solver failed in %s: %s", lane.id(), tail(solve.stderr, 300))
	}
	score, err := lane.runCmd("python3", []string{"/workspace/bench/scorer.py", "/workspace/bench/submissions.json", "/workspace/bench/scores.json"}, 60)
	if err != nil {
		return laneResult{}, err
	}
	if !score.success {
		return laneResult{}, fmt.Errorf("scorer failed in %s: %s", lane.id(), tail(score.stderr, 300))
	}
	out, err := lane.runCmd("sh", []string{"-c", "cat /workspace/bench/scores.json"}, 15)
	if err != nil {
		return laneResult{}, err
	}
	var scores []scored
	if err := json.Unmarshal([]byte(out.stdout), &scores); err != nil {
		return laneResult{}, fmt.Errorf("scores unreadable in %s: %w", lane.id(), err)
	}
	return laneResult{Scores: scores, EnvHash: envHash}, nil
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

func killQuietly(m machine) {
	_ = m.kill() // teardown must never mask the result
}

type sweepResult struct {
	scores       []scored
	envHashes    []string
	wallSeconds  float64
}

func runSweep(fork func(runtimeID string, count int) ([]machine, error), base machine, tasks []task, lanes int) (sweepResult, error) {
	started := time.Now()
	shards := shardTasks(tasks, lanes)
	workers, err := fork(base.id(), len(shards))
	if err != nil {
		return sweepResult{}, err
	}
	defer func() {
		for _, w := range workers {
			killQuietly(w)
		}
	}()
	perLane := make([]laneResult, len(shards))
	errs := make([]error, len(shards))
	var wg sync.WaitGroup
	for i, w := range workers {
		wg.Add(1)
		go func(i int, w machine) {
			defer wg.Done()
			r, err := runLane(w, shards[i])
			perLane[i] = r
			errs[i] = err
		}(i, w)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return sweepResult{}, err
		}
	}
	r := sweepResult{wallSeconds: time.Since(started).Seconds()}
	for _, l := range perLane {
		r.scores = append(r.scores, l.Scores...)
		r.envHashes = append(r.envHashes, l.EnvHash)
	}
	return r, nil
}

func renderReport(r sweepResult, seqSeconds float64, tasks int) string {
	points := 0.0
	for _, s := range r.scores {
		points += s.Score
	}
	unique := map[string]bool{}
	for _, h := range r.envHashes {
		unique[h] = true
	}
	attribution := "IDENTICAL — attribution holds"
	if len(unique) != 1 {
		attribution = fmt.Sprintf("%d distinct — ATTRIBUTION BROKEN", len(unique))
	}
	return strings.Join([]string{
		fmt.Sprintf("tasks: %d, scored: %d, points: %.0f/%d (%.0f%% — the solver's fixed skill, correctly measured)", tasks, len(r.scores), points, len(r.scores), points/float64(len(r.scores))*100),
		fmt.Sprintf("environment hashes across lanes: %s", attribution),
		fmt.Sprintf("sweep wall-clock: %.1fs vs sequential estimate %.1fs — %.1fx", r.wallSeconds, seqSeconds, seqSeconds/r.wallSeconds),
	}, "\n")
}

