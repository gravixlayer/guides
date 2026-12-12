// Prior authorization processing — Go port.
//
// Clinical facts out of the EHR through a pixel-invoked export, into the payer
// console through validated entry — the deterministic auth number matches.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed ehr_app.py
var ehrSource string

//go:embed payer_app.py
var payerSource string

var clinical = map[string]string{
	"patient_id":         "PT-448201",
	"diagnosis_code":     "M17.9",
	"procedure_code":     "27447",
	"ordering_provider":  "Dr. A. Reyes",
}

const npi = "1043728195"

var payerFields = []string{"patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi"}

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

func exportButtonActions(anchor [2]float64) []map[string]any {
	return []map[string]any{
		{"kind": "click", "x": anchor[0], "y": anchor[1]},
		{"kind": "wait", "ms": 400},
	}
}

func payerEntryActions(anchors map[string][2]float64, facts map[string]string) []map[string]any {
	actions := []map[string]any{}
	for _, field := range payerFields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": facts[field]}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["submit"]
	actions = append(actions, map[string]any{"kind": "click", "x": xy[0], "y": xy[1]})
	return actions
}

// expectedAuth — the payer's deterministic authorization: sha256 of the
// pipe-joined clinical facts, first 8 hex digits uppercased.
func expectedAuth() string {
	joined := strings.Join([]string{
		clinical["patient_id"], clinical["diagnosis_code"], clinical["procedure_code"],
		clinical["ordering_provider"], npi,
	}, "|")
	sum := sha256.Sum256([]byte(joined))
	return "AUTH-" + strings.ToUpper(hex.EncodeToString(sum[:])[:8])
}

type authResult struct {
	logged   string
	expected string
}

func verifyAuth(result authResult) (bool, string) {
	exact := result.logged == result.expected && result.logged != ""
	if exact {
		return true, fmt.Sprintf("EXACT — payer-issued %s matches the independently computed authorization", result.logged)
	}
	return false, fmt.Sprintf("MISMATCH — logged %s · expected %s", orNothing(result.logged), result.expected)
}

func orNothing(s string) string {
	if s == "" {
		return "nothing"
	}
	return s
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func clinicalSeed() (string, error) {
	raw, err := json.Marshal(clinical)
	return string(raw), err
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
