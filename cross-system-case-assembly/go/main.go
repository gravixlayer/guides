// Cross-system case assembly — Go port.
//
// Two systems that never integrated; the case file assembled through
// pixel-invoked exports. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed system_a.py
var systemASource string

//go:embed system_b.py
var systemBSource string

var caseTruth = map[string]string{
	"insured":        "Harrow Manufacturing LLC",
	"policy_no":      "POL-88412-HM",
	"coverage_limit": "2500000",
	"claim_id":       "CLM-2024-0884",
	"loss_amount":    "184250.00",
	"loss_date":      "2024-09-14",
	"status":         "under review",
}

// truthOrder fixes the iteration order — map iteration is random in Go,
// and verification error messages must be stable.
var truthOrder = []string{"insured", "policy_no", "coverage_limit", "claim_id", "loss_amount", "loss_date", "status"}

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

func assembleCaseFile(facts map[string]string) string {
	return strings.Join([]string{
		"CASE FILE — assembled for review",
		fmt.Sprintf("insured: %s", facts["insured"]),
		fmt.Sprintf("policy: %s · coverage limit $%s", facts["policy_no"], facts["coverage_limit"]),
		fmt.Sprintf("claim: %s · loss $%s on %s", facts["claim_id"], facts["loss_amount"], facts["loss_date"]),
		fmt.Sprintf("status: %s", facts["status"]),
	}, "\n")
}

func verifyAssembly(facts map[string]string) (bool, string) {
	mismatches := []string{}
	for _, k := range truthOrder {
		if facts[k] != caseTruth[k] {
			mismatches = append(mismatches, k)
		}
	}
	exact := len(mismatches) == 0
	if exact {
		return true, "EXACT — every fact exported through pixel-invoked menus and assembled correctly"
	}
	return false, fmt.Sprintf("MISMATCH on: %s", strings.Join(mismatches, ", "))
}

func systemASeed() (string, error) {
	raw, err := json.Marshal(map[string]string{
		"insured": caseTruth["insured"], "policy_no": caseTruth["policy_no"], "coverage_limit": caseTruth["coverage_limit"],
	})
	return string(raw), err
}

func systemBSeed() (string, error) {
	raw, err := json.Marshal(map[string]string{
		"claim_id": caseTruth["claim_id"], "loss_amount": caseTruth["loss_amount"],
		"loss_date": caseTruth["loss_date"], "status": caseTruth["status"],
	})
	return string(raw), err
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
