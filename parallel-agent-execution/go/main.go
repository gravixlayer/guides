// Parallel agent execution — prepare one machine, fork it into a fleet,
// partition the work, wall-clock the scaling.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret.
//
//	go run .                          the scaling sweep: 1, 2, 5, 10 workers
//	go run . --fanout 1,4 --shards 8 --rounds 2000000
//
// The artifact is the scaling table: same total work, same machine contents,
// only the worker count changes.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var template = envOr("GUIDE_TEMPLATE", "base-large")

const workdir = "/workspace/job"

// fixed-cost CPU work: hash-chaining — the measurement is the parallelism,
// not input noise. args: shard paths..., rounds last
const processor = `import sys, hashlib, json

shard_files = sys.argv[1:-1]
rounds = int(sys.argv[-1])
results = []
for path in shard_files:
    doc = open(path).read()
    digest = doc.encode()
    for _ in range(rounds):
        digest = hashlib.sha256(digest).digest()
    results.append({"doc": path.split("/")[-1], "lines": len(doc.splitlines()), "checksum": digest.hex()[:16]})
print(json.dumps({"processed": len(results), "lines": sum(r["lines"] for r in results), "checksums": sorted(r["checksum"] for r in results)}))
`

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// machine is everything the orchestration needs from one sandbox —
// injectable in tests, backed by the SDK in production.
type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
}

// client is the fleet boundary — creation and fork are injected,
// machine operations ride on the machine interface.
type client struct {
	create func() (machine, error)
	fork   func(runtimeID string, count int) ([]machine, error)
}

type args struct {
	fanout []int
	shards int
	rounds int
}

func parseArgs(argv []string) (args, error) {
	get := func(k string) string {
		for i, a := range argv {
			if a == k && i+1 < len(argv) {
				return argv[i+1]
			}
		}
		return ""
	}
	fanoutStr := get("--fanout")
	if fanoutStr == "" {
		fanoutStr = "1,2,5,10"
	}
	fanout := []int{}
	for _, x := range strings.Split(fanoutStr, ",") {
		n, err := strconv.Atoi(strings.TrimSpace(x))
		if err != nil {
			return args{}, fmt.Errorf("invalid --fanout value %q", x)
		}
		if n < 1 || n > 10 {
			return args{}, fmt.Errorf("--fanout is capped at 10 workers")
		}
		fanout = append(fanout, n)
	}
	shards := 10
	if s := get("--shards"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil {
			return args{}, fmt.Errorf("invalid --shards value %q", s)
		}
		shards = n
	}
	rounds := 50000
	if r := get("--rounds"); r != "" {
		n, err := strconv.Atoi(r)
		if err != nil {
			return args{}, fmt.Errorf("invalid --rounds value %q", r)
		}
		rounds = n
	}
	return args{fanout: fanout, shards: shards, rounds: rounds}, nil
}

func shardManifest(shards int) map[string]string {
	files := map[string]string{}
	for i := 0; i < shards; i++ {
		var b strings.Builder
		for j := 0; j < 400; j++ {
			fmt.Fprintf(&b, "shard-%d line %d: event op=%d latency_ms=%d\n", i, j, j%7, (j*37)%211)
		}
		files[fmt.Sprintf("shard-%d.log", i)] = b.String()
	}
	return files
}

// partition splits shard indices into n round-robin groups — deterministic, lossless.
func partition(shards, n int) [][]int {
	groups := make([][]int, n)
	for i := range groups {
		groups[i] = []int{}
	}
	for i := 0; i < shards; i++ {
		groups[i%n] = append(groups[i%n], i)
	}
	out := [][]int{}
	for _, g := range groups {
		if len(g) > 0 {
			out = append(out, g)
		}
	}
	return out
}

type workerResult struct {
	processed int
	lines     int
}

type processOutput struct {
	Processed int `json:"processed"`
	Lines     int `json:"lines"`
}

type row struct {
	workers         int
	wallMs          float64
	shardsProcessed int
	lines           int
}

func runConfiguration(c client, files map[string]string, workers, rounds int) (row, error) {
	parent, err := c.create()
	if err != nil {
		return row{}, fmt.Errorf("create parent: %w", err)
	}
	children := []machine{}
	started := time.Now()

	// destruction is part of the contract: failures are reported, never
	// swallowed — a leaked machine is an operator-visible event, not silence
	cleanup := func() {
		targets := append(append([]machine{}, children...), parent)
		var wg sync.WaitGroup
		var mu sync.Mutex
		failures := []string{}
		for _, t := range targets {
			wg.Add(1)
			go func(m machine) {
				defer wg.Done()
				if err := m.kill(); err != nil {
					mu.Lock()
					failures = append(failures, fmt.Sprintf("%s: %v", m.id(), err))
					mu.Unlock()
				}
			}(t)
		}
		wg.Wait()
		for _, f := range failures {
			fmt.Fprintf(os.Stderr, "cleanup failure: %s\n", f)
		}
	}
	defer cleanup()

	// parallel writes — serializing them would charge the measurement for harness cost
	type kv struct{ k, v string }
	uploads := []kv{{"process.py", processor}}
	names := make([]string, 0, len(files))
	for k := range files {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		uploads = append(uploads, kv{k, files[k]})
	}
	var wg sync.WaitGroup
	errCh := make(chan error, len(uploads))
	sem := make(chan struct{}, 16)
	for _, u := range uploads {
		wg.Add(1)
		go func(u kv) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if err := parent.writeFile(workdir+"/"+u.k, u.v); err != nil {
				errCh <- fmt.Errorf("upload %s: %w", u.k, err)
			}
		}(u)
	}
	wg.Wait()
	close(errCh)
	if err := <-errCh; err != nil {
		return row{}, err
	}

	machines := []machine{parent}
	if workers > 1 {
		// fork copies the machine byte-for-byte — dataset and processor included,
		// nothing is re-uploaded
		forked, err := c.fork(parent.id(), workers-1)
		if err != nil {
			return row{}, fmt.Errorf("fork: %w", err)
		}
		if len(forked) != workers-1 {
			return row{}, fmt.Errorf("%d of %d forks failed", workers-1-len(forked), workers-1)
		}
		children = append(children, forked...)
		machines = append(machines, forked...)
	}

	groups := partition(len(files), len(machines))

	process := func(w int, shardIdxs []int) (workerResult, error) {
		paths := []string{}
		for _, i := range shardIdxs {
			paths = append(paths, fmt.Sprintf("%s/shard-%d.log", workdir, i))
		}
		cmdArgs := append([]string{workdir + "/process.py"}, paths...)
		cmdArgs = append(cmdArgs, strconv.Itoa(rounds))
		r, err := machines[w].runCmd("python3", cmdArgs, 600)
		if err != nil {
			return workerResult{}, fmt.Errorf("worker %d: %w", w, err)
		}
		if r.exitCode != 0 {
			tail := r.stderr
			if len(tail) > 400 {
				tail = tail[len(tail)-400:]
			}
			return workerResult{}, fmt.Errorf("worker %d failed (exit %d): %s", w, r.exitCode, tail)
		}
		lines := strings.Split(strings.TrimSpace(r.stdout), "\n")
		var out processOutput
		if err := json.Unmarshal([]byte(lines[len(lines)-1]), &out); err != nil {
			return workerResult{}, fmt.Errorf("worker %d output: %w", w, err)
		}
		return workerResult{processed: out.Processed, lines: out.Lines}, nil
	}

	results := make([]workerResult, len(groups))
	errs := make([]error, len(groups))
	wg = sync.WaitGroup{}
	for w, g := range groups {
		wg.Add(1)
		go func(w int, g []int) {
			defer wg.Done()
			results[w], errs[w] = process(w, g)
		}(w, g)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return row{}, err
		}
	}

	totalShards, totalLines := 0, 0
	for _, r := range results {
		totalShards += r.processed
		totalLines += r.lines
	}
	return row{
		workers:         len(machines),
		wallMs:          float64(time.Since(started).Milliseconds()),
		shardsProcessed: totalShards,
		lines:           totalLines,
	}, nil
}

func run(c client, a args) ([]row, error) {
	files := shardManifest(a.shards)
	rows := []row{}
	for _, workers := range a.fanout {
		if workers > a.shards {
			continue
		}
		fmt.Printf("fan-out %d: prepare once, fork %d, process %d shards…\n", workers, workers-1, a.shards)
		r, err := runConfiguration(c, files, workers, a.rounds)
		if err != nil {
			return rows, err
		}
		rows = append(rows, r)
		fmt.Printf("fan-out %d: %d shards, %d lines in %.1fs\n", r.workers, r.shardsProcessed, r.lines, r.wallMs/1000)
	}
	return rows, nil
}

func renderTable(rows []row) string {
	base := float64(1)
	if len(rows) > 0 {
		base = rows[0].wallMs
		for _, r := range rows {
			if r.workers == 1 {
				base = r.wallMs
				break
			}
		}
	}
	// fixed-width columns: every cell padded to its header width — the table
	// must align in any monospace rendering, artifact or docs embed
	type col struct {
		head  string
		width int
		cell  func(row) string
	}
	cols := []col{
		{"workers", 7, func(r row) string { return strconv.Itoa(r.workers) }},
		{"wall-clock", 10, func(r row) string { return fmt.Sprintf("%.1fs", r.wallMs/1000) }},
		{"speedup", 7, func(r row) string { return fmt.Sprintf("%.2fx", base/r.wallMs) }},
		{"shards", 6, func(r row) string { return strconv.Itoa(r.shardsProcessed) }},
		{"lines", 5, func(r row) string { return strconv.Itoa(r.lines) }},
	}
	pad := func(s string, w int) string {
		for len(s) < w {
			s += " "
		}
		return s
	}
	line := func(cells []string) string {
		parts := make([]string, len(cells))
		for i, c := range cells {
			parts[i] = pad(c, cols[i].width)
		}
		return strings.Join(parts, " | ")
	}
	heads := make([]string, len(cols))
	seps := make([]string, len(cols))
	for i, c := range cols {
		heads[i] = c.head
		seps[i] = strings.Repeat("-", c.width)
	}
	out := []string{line(heads), strings.Join(seps, "-+-")}
	for _, r := range rows {
		cells := make([]string, len(cols))
		for i, c := range cols {
			cells[i] = c.cell(r)
		}
		out = append(out, line(cells))
	}
	return strings.Join(out, "\n")
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	a, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	c, err := newSdkClientAdapter()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	rows, err := run(c, a)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("\n" + renderTable(rows))
}
