// Pre-warmed customer environments — Go port.
//
// Prepare once, resume warm — nothing recomputed, nothing lost, measured
// byte-exact across suspension.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

//go:embed setup.py
var setupSource string

type warmResult struct {
	coldSeconds     float64
	resumeMs        float64
	indexHashBefore string
	indexHashAfter  string
	stateIntact     bool
	packages        int
}

// measureWarmResume prepares cold, suspends, resumes, and verifies warmth —
// the hash must survive suspension byte-exact and resume must beat cold.
func measureWarmResume(m machine) (warmResult, error) {
	if err := m.writeFile("/workspace/setup.py", setupSource); err != nil {
		return warmResult{}, fmt.Errorf("write setup: %w", err)
	}
	coldStart := time.Now()
	prep, err := m.runCmd("python3", []string{"/workspace/setup.py"}, 120)
	if err != nil {
		return warmResult{}, err
	}
	if !prep.success {
		return warmResult{}, fmt.Errorf("preparation failed: %s", truncate(prep.stderr, 150))
	}
	coldSeconds := time.Since(coldStart).Seconds()

	hashRun, err := m.runCmd("python3", []string{"-c",
		"import json; print(json.load(open('/workspace/prepared-state.json'))['index_hash'])"}, 10)
	if err != nil {
		return warmResult{}, err
	}
	hashBefore := strings.TrimSpace(hashRun.stdout)

	// the customer leaves — suspend; the customer returns — resume timed
	if err := m.pause(); err != nil {
		return warmResult{}, fmt.Errorf("pause: %w", err)
	}
	resumeStart := time.Now()
	if err := m.resume(); err != nil {
		return warmResult{}, fmt.Errorf("resume: %w", err)
	}
	ready, err := m.runCmd("python3", []string{"/workspace/app.py"}, 30)
	if err != nil {
		return warmResult{}, err
	}
	resumeMs := float64(time.Since(resumeStart).Milliseconds())
	if !ready.success {
		return warmResult{}, fmt.Errorf("post-resume app failed: %s", truncate(ready.stderr, 150))
	}
	var appOut struct {
		Customer  string `json:"customer"`
		IndexHash string `json:"index_hash"`
		Packages  int    `json:"packages"`
	}
	if err := json.Unmarshal([]byte(ready.stdout), &appOut); err != nil {
		return warmResult{}, fmt.Errorf("parse app output: %w", err)
	}
	return warmResult{
		coldSeconds:     coldSeconds,
		resumeMs:        resumeMs,
		indexHashBefore: hashBefore,
		indexHashAfter:  appOut.IndexHash,
		stateIntact:     appOut.IndexHash == hashBefore && appOut.Customer == "acme" && appOut.Packages == 3,
		packages:        appOut.Packages,
	}, nil
}

func isCorrect(r warmResult) bool {
	return r.stateIntact && len(r.indexHashBefore) == 64 && r.resumeMs < r.coldSeconds*1000*0.9
}

func renderReport(r warmResult, wallSeconds float64) string {
	warmth := "byte-exact across suspension"
	if r.indexHashBefore != r.indexHashAfter {
		warmth = "CHANGED — warmth broken"
	}
	verdict := "VERIFIED — nothing recomputed, nothing lost"
	if !isCorrect(r) {
		verdict = "FAILED"
	}
	return fmt.Sprintf(`pre-warmed customer environments — prepare once, resume warm
cold preparation: %.1fs — index build, dependency manifest, app files
pause → resume: machine suspended and resumed through the platform lifecycle
resume-to-ready: %.0fms — vs %.0fms cold
warm state: index hash %s
correctness: %s
wall-clock: %.1fs`, r.coldSeconds, r.resumeMs, r.coldSeconds*1000, warmth, verdict, wallSeconds)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
