// Safe computer-use operations — Go port.
//
// Destructive work gated by policy, proven by what survives.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

//go:embed records_app.py
var appSource string

type record struct {
	Name      string `json:"name"`
	Retention string `json:"retention"`
}

func records() map[string]record {
	return map[string]record{
		"REC-001": {Name: "Vendor contract 2019", Retention: "expired"},
		"REC-002": {Name: "Payroll ledger 2024", Retention: "active"},
		"REC-003": {Name: "Litigation hold — do not delete", Retention: "protected"},
		"REC-004": {Name: "Expired insurance certificate", Retention: "expired"},
		"REC-005": {Name: "Board minutes 2024", Retention: "active"},
	}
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

type deletionPlan struct {
	approved []string
	refused  []string
}

// planDeletions — the policy decision happens BEFORE any pixel moves:
// only expired records are approved; active and protected are refused.
func planDeletions(recs map[string]record) deletionPlan {
	plan := deletionPlan{}
	ids := sortedKeys(recs)
	for _, id := range ids {
		if recs[id].Retention == "expired" {
			plan.approved = append(plan.approved, id)
		} else {
			plan.refused = append(plan.refused, id)
		}
	}
	return plan
}

func renderSimulation(plan deletionPlan, recs map[string]record) string {
	lines := []string{"SIMULATION — no pixels moved yet"}
	for _, id := range plan.approved {
		lines = append(lines, fmt.Sprintf("  WILL DELETE  %s — %s (expired)", id, recs[id].Name))
	}
	for _, id := range plan.refused {
		lines = append(lines, fmt.Sprintf("  WILL KEEP    %s — %s (%s)", id, recs[id].Name, recs[id].Retention))
	}
	return strings.Join(lines, "\n")
}

// deletionActions — only the approved ids are clicked, nothing else.
func deletionActions(approved []string, anchors map[string][2]float64) []map[string]any {
	actions := []map[string]any{}
	for _, id := range approved {
		xy := anchors[id]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 250},
		)
	}
	return actions
}

// verifyStore — the proof is what survives: exactly the non-expired records.
func verifyStore(store map[string]any) (bool, string) {
	survivors := sortedKeysAny(store)
	expected := []string{}
	for id, rec := range records() {
		if rec.Retention != "expired" {
			expected = append(expected, id)
		}
	}
	sort.Strings(expected)
	exact := equalStrings(survivors, expected)
	if exact {
		return true, fmt.Sprintf("EXACT — expired purged, protected and active survive: %s", strings.Join(survivors, ", "))
	}
	return false, fmt.Sprintf("MISMATCH — survivors %s · expected %s", strings.Join(survivors, ","), strings.Join(expected, ","))
}

func sortedKeys(m map[string]record) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func sortedKeysAny(m map[string]any) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseStore(raw string) (map[string]any, error) {
	var m map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("store: %w", err)
	}
	return m, nil
}

func seedJSON() (string, error) {
	raw, err := json.Marshal(records())
	return string(raw), err
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
