// Mainframe terminal operations — Go port.
//
// Positional keyboard entry exactly like 3270 work, batch totals exact.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
)

//go:embed terminal_app.py
var appSource string

type policy struct {
	PolicyNo string `json:"policy_no"`
	Insured  string `json:"insured"`
	Premium  string `json:"premium"`
}

var policies = []policy{
	{PolicyNo: "PL-77341", Insured: "Harrow Manufacturing", Premium: "12480.00"},
	{PolicyNo: "PL-77342", Insured: "Baltic Retail Group", Premium: "8920.50"},
	{PolicyNo: "PL-77343", Insured: "Cobalt Health Partners", Premium: "23150.25"},
	{PolicyNo: "PL-77344", Insured: "Delta Freight Lines", Premium: "15670.00"},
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

// policyEntryActions — the 3270 discipline: click the screen once, type the
// PENT transaction, then positional fields separated by Tab, Enter commits.
func policyEntryActions(screenAnchor [2]float64, p policy) []map[string]any {
	actions := []map[string]any{
		{"kind": "click", "x": screenAnchor[0], "y": screenAnchor[1]},
		{"kind": "wait", "ms": 200},
		{"kind": "type", "key": map[string]any{"text": "PENT"}},
		{"kind": "press", "key": "Return"},
		{"kind": "wait", "ms": 300},
	}
	values := []string{p.PolicyNo, p.Insured, p.Premium}
	for i, v := range values {
		actions = append(actions, map[string]any{"kind": "type", "key": map[string]any{"text": v}})
		if i < len(values)-1 {
			actions = append(actions, map[string]any{"kind": "press", "key": "Tab"})
		}
		actions = append(actions, map[string]any{"kind": "wait", "ms": 150})
	}
	actions = append(actions,
		map[string]any{"kind": "press", "key": "Return"},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func expectedTotal() float64 {
	total := 0.0
	for _, p := range policies {
		v, _ := strconv.ParseFloat(p.Premium, 64)
		total += v
	}
	return math.Round(total*100) / 100
}

type storeEntry struct {
	PolicyNo string `json:"policy_no"`
	Insured  string `json:"insured"`
	Premium  string `json:"premium"`
}

type store struct {
	Entered []storeEntry `json:"entered"`
}

func verifyStore(s store) (bool, string) {
	entered := s.Entered
	ids := []string{}
	for _, e := range entered {
		ids = append(ids, e.PolicyNo)
	}
	sort.Strings(ids)
	expectedIDs := []string{}
	truth := map[string]policy{}
	for _, p := range policies {
		expectedIDs = append(expectedIDs, p.PolicyNo)
		truth[p.PolicyNo] = p
	}
	sort.Strings(expectedIDs)
	idsExact := equalStrings(ids, expectedIDs)
	mismatch := ""
	for _, e := range entered {
		t, ok := truth[e.PolicyNo]
		if !ok || t.Insured != e.Insured || t.Premium != e.Premium {
			mismatch = e.PolicyNo
			break
		}
	}
	exact := idsExact && mismatch == "" && len(entered) == len(policies)
	if exact {
		return true, fmt.Sprintf("EXACT — %d/4 policies committed positionally, batch total $%.2f", len(entered), expectedTotal())
	}
	detail := fmt.Sprintf("MISMATCH — %d entered", len(entered))
	if mismatch != "" {
		detail += fmt.Sprintf(", first bad: %s", mismatch)
	}
	return false, detail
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

func policiesSeed() (string, error) {
	raw, err := json.Marshal(policies)
	return string(raw), err
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseStore(raw string) (store, error) {
	var s store
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return store{Entered: []storeEntry{}}, nil
	}
	if err := json.Unmarshal([]byte(trimmed), &s); err != nil {
		return s, fmt.Errorf("store: %w", err)
	}
	return s, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
