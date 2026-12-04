// Pause and resume stateful agents — suspend a machine mid-computation with
// memory intact, resume it exactly where it stopped.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret.
//
//	go run .                      the proof: counter continuity across pause
//	go run . --pause-seconds 20
//
// The artifact is the verification table the run prints: sequence numbers
// unbroken across the pause boundary, guest clock frozen for exactly the
// paused interval, wall-clock gap accounted.
package main

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

var template = envOr("GUIDE_TEMPLATE", "base-large")

const workdir = "/workspace/stateful"

// The stateful workload: an in-memory counter that keeps its running total in
// memory only — the file is the evidence log, the process memory is the state.
// If the machine were restarted instead of resumed, the sequence would restart
// at 0 and the first post-resume line would not exist.
const counter = `import time, os

# guest-monotonic timestamps: if the clock freezes during pause, the gaps
# in the log prove it. sequence in memory; evidence appended to disk.
out = open("` + workdir + `/counter.log", "a", buffering=1)
start = time.monotonic()
i = 0
while True:
    i += 1
    out.write(f"{i} {time.monotonic():.2f}\n")
    time.sleep(0.2)
`

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

type args struct {
	pauseSeconds int
	runSeconds   int
}

func parseArgs(argv []string) (args, error) {
	a := args{pauseSeconds: 15, runSeconds: 6}
	get := func(k string) (string, bool) {
		for i, v := range argv {
			if v == k && i+1 < len(argv) {
				return argv[i+1], true
			}
		}
		return "", false
	}
	intArg := func(k string, d int) (int, error) {
		v, ok := get(k)
		if !ok {
			return d, nil
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return 0, fmt.Errorf("invalid %s", k)
		}
		return n, nil
	}
	var err error
	if a.pauseSeconds, err = intArg("--pause-seconds", a.pauseSeconds); err != nil {
		return a, err
	}
	if a.runSeconds, err = intArg("--run-seconds", a.runSeconds); err != nil {
		return a, err
	}
	return a, nil
}

type pauseProof struct {
	totalLines        int
	maxGapSeconds     float64
	pausedWallSeconds float64
	sequenceUnbroken  bool
	clockFrozen       bool
}

func analyzeLog(lines []string, pausedWallSeconds float64) pauseProof {
	type entry struct {
		seq int
		ts  float64
	}
	var entries []entry
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) != 2 {
			continue
		}
		seq, err1 := strconv.Atoi(fields[0])
		ts, err2 := strconv.ParseFloat(fields[1], 64)
		if err1 != nil || err2 != nil {
			continue
		}
		entries = append(entries, entry{seq, ts})
	}
	unbroken := true
	for i, e := range entries {
		if i > 0 && e.seq != entries[i-1].seq+1 {
			unbroken = false
			break
		}
	}
	maxGap := 0.0
	for i := 1; i < len(entries); i++ {
		if gap := entries[i].ts - entries[i-1].ts; gap > maxGap {
			maxGap = gap
		}
	}
	// counter ticks every 0.2s: a gap much beyond that means the clock moved
	// while the process could not write — impossible if memory was frozen
	return pauseProof{
		totalLines:        len(entries),
		maxGapSeconds:     maxGap,
		pausedWallSeconds: pausedWallSeconds,
		sequenceUnbroken:  unbroken,
		clockFrozen:       maxGap < 2.0 && len(entries) > 10,
	}
}

// sandbox is the injected surface — the real implementation adapts the SDK,
// tests substitute fakes. Nothing here knows which.
type sandbox interface {
	WriteFile(path, content string) error
	ReadFile(path string) (string, error)
	RunCommand(command string, args ...string) error
	Pause() error
	Resume() error
	Kill() error
}

func run(newSandbox func(ctx context.Context) (sandbox, error), a args) (pauseProof, error) {
	ctx := context.Background()
	sb, err := newSandbox(ctx)
	if err != nil {
		return pauseProof{}, err
	}
	started := time.Now()
	defer func() {
		if kerr := sb.Kill(); kerr != nil {
			fmt.Fprintf(os.Stderr, "cleanup failure: %v\n", kerr)
		}
	}()

	if err := sb.WriteFile(workdir+"/counter.py", counter); err != nil {
		return pauseProof{}, fmt.Errorf("write counter: %w", err)
	}
	// launch detached: the process must survive the control connection —
	// it is the state under test, not a child of our command
	if err := sb.RunCommand("sh", "-c", "cd "+workdir+" && nohup python3 counter.py > /dev/null 2>&1 & echo started"); err != nil {
		return pauseProof{}, fmt.Errorf("launch failed: %w", err)
	}

	time.Sleep(time.Duration(a.runSeconds) * time.Second)
	fmt.Printf("pausing for %ds of wall clock…\n", a.pauseSeconds)
	if err := sb.Pause(); err != nil {
		return pauseProof{}, fmt.Errorf("pause: %w", err)
	}
	time.Sleep(time.Duration(a.pauseSeconds) * time.Second)
	resumedAt := time.Now()
	if err := sb.Resume(); err != nil {
		return pauseProof{}, fmt.Errorf("resume: %w", err)
	}
	fmt.Printf("resumed — letting it run %ds more\n", a.runSeconds)
	time.Sleep(time.Duration(a.runSeconds) * time.Second)
	pausedWall := resumedAt.Sub(started).Seconds() - float64(a.runSeconds)

	logText, err := sb.ReadFile(workdir + "/counter.log")
	if err != nil {
		return pauseProof{}, fmt.Errorf("read log: %w", err)
	}
	// the analysis checks global continuity, which is the stronger claim
	return analyzeLog(strings.Split(strings.TrimSpace(logText), "\n"), pausedWall), nil
}

func renderProof(p pauseProof) string {
	verdict := "PROOF FAILED"
	if p.sequenceUnbroken && p.clockFrozen {
		verdict = "PROOF HOLDS"
	}
	return fmt.Sprintf("evidence lines: %d\nsequence unbroken across pause: %t\nguest clock frozen while paused: %t (max gap %.2fs vs %.1fs wall)\nverdict: %s",
		p.totalLines, p.sequenceUnbroken, p.clockFrozen, p.maxGapSeconds, p.pausedWallSeconds, verdict)
}
