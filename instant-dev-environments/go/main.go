// Instant dev environments from snapshots — boot once, snapshot warm,
// measure cold-vs-warm startup.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret.
//
//	go run .                    3 cold boots vs 3 warm restores, median table
//	go run . --iterations 5
//
// The artifact is the comparison table: time from create() to the dev server
// actually answering HTTP, cold vs warm.
package main

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

var template = envOr("GUIDE_TEMPLATE", "base-large")

const workdir = "/workspace/dev"

var snapName = fmt.Sprintf("devwarm-%d", os.Getpid())

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// A dev server with a dependency chain — realistic, not a toy http.server.
const server = `from flask import Flask, jsonify
import numpy
app = Flask(__name__)

@app.route("/")
def index():
    return jsonify({"status": "ready", "numpy": numpy.__version__})

app.run(host="0.0.0.0", port=8000)
`

func parseArgs(argv []string) (int, error) {
	for i, v := range argv {
		if v == "--iterations" && i+1 < len(argv) {
			n, err := strconv.Atoi(argv[i+1])
			if err != nil || n < 1 || n > 20 {
				return 0, fmt.Errorf("invalid --iterations")
			}
			return n, nil
		}
	}
	return 3, nil
}

// sandbox is the injected surface — the real implementation adapts the SDK,
// tests substitute fakes.
type sandbox interface {
	WriteFile(path, content string) error
	RunCommand(command string, timeoutSeconds int, args ...string) (stdout string, err error)
	Kill() error
	RuntimeID() string
}

// snapshotter is the injected snapshot surface.
type snapshotter interface {
	CreateSnapshot(runtimeID, name, kind string) error
	DeleteSnapshot(name string) error
}

func prepareCold(sb sandbox) error {
	if _, err := sb.RunCommand("sh", 300, "-c", "pip install --quiet flask numpy 2>&1 | tail -1; echo done"); err != nil {
		return fmt.Errorf("dependency install failed: %w", err)
	}
	if err := sb.WriteFile(workdir+"/server.py", server); err != nil {
		return err
	}
	if _, err := sb.RunCommand("sh", 30, "-c", "cd "+workdir+" && nohup python3 server.py > server.log 2>&1 & echo launched"); err != nil {
		return fmt.Errorf("server launch failed: %w", err)
	}
	return nil
}

// awaitReady polls inside the guest until the server answers — readiness is
// serving, not booting.
func awaitReady(sb sandbox, budget time.Duration) error {
	deadline := time.Now().Add(budget)
	for {
		out, err := sb.RunCommand("sh", 15, "-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo ready || echo waiting")
		if err == nil && strings.Contains(out, "ready") {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("server never became ready")
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func killQuietly(sb sandbox) {
	if err := sb.Kill(); err != nil {
		fmt.Fprintf(os.Stderr, "cleanup failure: %s: %v\n", sb.RuntimeID(), err)
	}
}

// measureCold: fresh machine, full install, start server, wait for serving.
func measureCold(newSandbox func() (sandbox, error)) (float64, error) {
	started := time.Now()
	sb, err := newSandbox()
	if err != nil {
		return 0, err
	}
	defer killQuietly(sb)
	if err := prepareCold(sb); err != nil {
		return 0, err
	}
	if err := awaitReady(sb, 60*time.Second); err != nil {
		return 0, err
	}
	return time.Since(started).Seconds(), nil
}

// measureWarm: restore the snapshot — server is already running in memory.
func measureWarm(newSandboxFromSnapshot func(string) (sandbox, error), snapshot string) (float64, error) {
	started := time.Now()
	sb, err := newSandboxFromSnapshot(snapshot)
	if err != nil {
		return 0, err
	}
	defer killQuietly(sb)
	if err := awaitReady(sb, 60*time.Second); err != nil {
		return 0, err
	}
	return time.Since(started).Seconds(), nil
}

func median(xs []float64) float64 {
	s := append([]float64{}, xs...)
	sort.Float64s(s)
	return s[len(s)/2]
}

func renderTable(cold, warm []float64) string {
	cm, wm := median(cold), median(warm)
	fmtList := func(xs []float64) string {
		var parts []string
		for _, x := range xs {
			parts = append(parts, fmt.Sprintf("%.1fs", x))
		}
		return strings.Join(parts, " ")
	}
	return fmt.Sprintf("cold boots (%d):  %s  → median %.1fs\nwarm boots (%d):  %s  → median %.1fs\nspeedup at median: %.1fx",
		len(cold), fmtList(cold), cm, len(warm), fmtList(warm), wm, cm/wm)
}

func run(ctx context.Context, newSandbox func() (sandbox, error), newSandboxFromSnapshot func(string) (sandbox, error), snaps snapshotter, iterations int) ([]float64, []float64, error) {
	// bake the warm snapshot once: full cold prepare, then capture with memory —
	// the server process is frozen mid-serve, not merely the files
	fmt.Println("baking snapshot: cold prepare, then hot capture with the server running…")
	baker, err := newSandbox()
	if err != nil {
		return nil, nil, err
	}
	bakeErr := func() error {
		defer killQuietly(baker)
		if err := prepareCold(baker); err != nil {
			return err
		}
		if err := awaitReady(baker, 60*time.Second); err != nil {
			return err
		}
		return snaps.CreateSnapshot(baker.RuntimeID(), snapName, "hot")
	}()
	if bakeErr != nil {
		return nil, nil, bakeErr
	}

	var cold, warm []float64
	defer func() {
		if err := snaps.DeleteSnapshot(snapName); err != nil {
			fmt.Fprintf(os.Stderr, "snapshot cleanup failure: %v\n", err)
		}
	}()
	for i := 0; i < iterations; i++ {
		c, err := measureCold(newSandbox)
		if err != nil {
			return nil, nil, err
		}
		cold = append(cold, c)
		fmt.Printf("cold boot %d: %.1fs\n", i+1, c)
	}
	for i := 0; i < iterations; i++ {
		w, err := measureWarm(newSandboxFromSnapshot, snapName)
		if err != nil {
			return nil, nil, err
		}
		warm = append(warm, w)
		fmt.Printf("warm boot %d: %.1fs\n", i+1, w)
	}
	return cold, warm, nil
}
