// No-API platform data entry — Go port.
//
// Claims entered into a system that offers nothing but a screen — pixel
// interaction only, backend-exact verification. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed legacy_app.py
var appSource string

type claim struct {
	ID       string
	Provider string
	Amount   string
}

var claims = []claim{
	{ID: "CLM-1001", Provider: "MERIDIAN HEALTH", Amount: "1240.50"},
	{ID: "CLM-1002", Provider: "BLUEPORT CLINIC", Amount: "318.75"},
	{ID: "CLM-1003", Provider: "HARROW MEDICAL", Amount: "2915.00"},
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

// entryActions — one claim per server-side batch: three fields then submit.
func entryActions(anchors map[string][2]float64, c claim) []map[string]any {
	actions := []map[string]any{}
	fields := []struct{ key, value string }{
		{"claim_id", c.ID}, {"provider", c.Provider}, {"amount", c.Amount},
	}
	for _, f := range fields {
		xy := anchors[f.key]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": f.value}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["submit"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

// verify — backend-exact: the application database rows, title-case keys and all.
func verify(rows []map[string]any) (bool, string) {
	exact := len(rows) == len(claims)
	if exact {
		for i, c := range claims {
			if rows[i]["Claim ID"] != c.ID || rows[i]["Provider"] != c.Provider || rows[i]["Amount"] != c.Amount {
				exact = false
				break
			}
		}
	}
	if exact {
		return true, "EXACT — every record pixel-entered and backend-verified"
	}
	return false, fmt.Sprintf("MISMATCH — %d/%d records in the application database", len(rows), len(claims))
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseRegister(raw string) ([]map[string]any, error) {
	rows := []map[string]any{}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			return nil, fmt.Errorf("parse row: %w", err)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
