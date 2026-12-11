// Autonomous CI repair — Go port.
//
// Red in, green out, minimal fix — the repair loop runs inside the sandbox.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed calc.py
var calcSource string

//go:embed test_calc.py
var testSource string

//go:embed repairer.py
var repairerSource string

const (
	expectedTestCount     = 5
	expectedMaxIterations = 3
	expectedDiagnosis     = "boundary-inversion"
)

type repairResult struct {
	Iterations  int    `json:"iterations"`
	BaselineRed bool   `json:"baseline_red"`
	Diagnosis   string `json:"diagnosis"`
	FixApplied  bool   `json:"fix_applied"`
	FinalGreen  bool   `json:"final_green"`
	TestCount   int    `json:"test_count"`
}

// runRepair executes the repair loop inside the sandbox — clone-equivalent,
// test, fix, verify. The red baseline is the repairer's own first observation,
// recorded inside the loop before any fix is applied, never assumed.
func runRepair(m machine) (repairResult, error) {
	if _, err := m.runCmd("mkdir", []string{"-p", "/workspace/repo/src", "/workspace/repo/tests"}, 10); err != nil {
		return repairResult{}, err
	}
	for path, content := range map[string]string{
		"/workspace/repo/src/calc.py":        calcSource,
		"/workspace/repo/tests/test_calc.py": testSource,
		"/workspace/repo/src/__init__.py":    "",
		"/workspace/repo/tests/__init__.py":  "",
		"/workspace/repairer.py":             repairerSource,
	} {
		if err := m.writeFile(path, content); err != nil {
			return repairResult{}, fmt.Errorf("write %s: %w", path, err)
		}
	}
	run, err := m.runCmd("python3", []string{"/workspace/repairer.py"}, 120)
	if err != nil {
		return repairResult{}, err
	}
	if !run.success {
		return repairResult{}, fmt.Errorf("repairer crashed: %s", truncate(run.stderr, 200))
	}
	lines := strings.Split(strings.TrimSpace(run.stdout), "\n")
	var repair repairResult
	if err := json.Unmarshal([]byte(lines[len(lines)-1]), &repair); err != nil {
		return repairResult{}, fmt.Errorf("parse repair result: %w", err)
	}
	return repair, nil
}

func isCorrect(repair repairResult) bool {
	return repair.BaselineRed &&
		repair.FinalGreen &&
		repair.TestCount == expectedTestCount &&
		repair.FixApplied &&
		repair.Diagnosis == expectedDiagnosis &&
		repair.Iterations <= expectedMaxIterations
}

func renderReport(repair repairResult, wallSeconds float64) string {
	baseline := "suite red as shipped — the failure is real"
	if !repair.BaselineRed {
		baseline = "SUITE GREEN ALREADY — fixture broken"
	}
	after := "STILL RED"
	if repair.FinalGreen {
		after = fmt.Sprintf("%d tests green", repair.TestCount)
	}
	verdict := "VERIFIED — one minimal fix, full suite green"
	if !isCorrect(repair) {
		verdict = "FAILED"
	}
	return fmt.Sprintf(`autonomous ci repair — red in, green out, minimal fix
baseline: %s
diagnosis: %s · fix applied: %v · iterations: %d
after repair: %s
correctness: %s
wall-clock: %.1fs`, baseline, repair.Diagnosis, repair.FixApplied, repair.Iterations, after, verdict, wallSeconds)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
