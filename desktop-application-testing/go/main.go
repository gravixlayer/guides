// Desktop application testing — Go port.
//
// Intent-driven cases executed through pixels, outcomes verified in the
// application's own behavior log. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed calc_app.py
var appSource string

type testCase struct {
	name   string
	keys   []string
	expect string
}

var testCases = []testCase{
	{name: "addition", keys: []string{"7", "+", "5", "="}, expect: "12"},
	{name: "multiplication", keys: []string{"C", "6", "*", "8", "="}, expect: "48"},
	{name: "subtraction", keys: []string{"C", "9", "-", "4", "="}, expect: "5"},
	{name: "divide by zero shows error, not a number", keys: []string{"C", "5", "/", "0", "="}, expect: "error"},
	{name: "clear resets state — stray input after clear does not chain", keys: []string{"C", "C", "2", "+", "2", "="}, expect: "4"},
}

type machine interface {
	kill()
	writeFile(path, content string) error
	runCmd(cmd string, args []string, timeoutSeconds int) (cmdResult, error)
	enableDisplay() error
	act(actions []map[string]any, settleMs, timeoutMs int) error
	waitStable(stableMs, timeoutMs int) error
}

type cmdResult struct {
	stdout  string
	success bool
}

// caseActions — one intent-driven case as one batch of key clicks.
func caseActions(anchors map[string][2]float64, c testCase) ([]map[string]any, error) {
	actions := []map[string]any{}
	for _, k := range c.keys {
		xy, ok := anchors[k]
		if !ok {
			return nil, fmt.Errorf("no anchor for key %q", k)
		}
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 130},
		)
	}
	return actions, nil
}

func verifySuite(results []string) (bool, string, int) {
	passed := 0
	for i, c := range testCases {
		if i < len(results) && results[i] == c.expect {
			passed++
		}
	}
	exact := passed == len(testCases) && len(results) == len(testCases)
	if exact {
		return true, fmt.Sprintf("EXACT — all %d intent-driven cases pass, pixels only", len(testCases)), passed
	}
	return false, fmt.Sprintf("MISMATCH — %d/%d cases pass", passed, len(testCases)), passed
}

func renderReport(results []string, wall float64) string {
	_, detail, _ := verifySuite(results)
	out := "desktop application testing — intent in, verdicts out, pixels throughout\n"
	out += fmt.Sprintf("cases executed: %d/%d\n", len(results), len(testCases))
	for i, c := range testCases {
		got := "nothing"
		mark := "FAIL"
		if i < len(results) {
			got = results[i]
			if results[i] == c.expect {
				mark = "pass"
			}
		}
		out += fmt.Sprintf("  %s · %s — expected %s, got %s\n", mark, c.name, c.expect, got)
	}
	out += fmt.Sprintf("correctness: %s\nwall-clock: %.1fs", detail, wall)
	return out
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseResults(raw string) ([]string, error) {
	out := []string{}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			return nil, fmt.Errorf("parse result row: %w", err)
		}
		s, _ := row["result"].(string)
		out = append(out, s)
	}
	return out, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
