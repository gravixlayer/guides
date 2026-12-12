// Healthcare EHR operations — Go port.
//
// Medication orders through the clinical safety gate — contraindicated orders
// refuse, safe orders land in the chart. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

//go:embed ehr_app.py
var appSource string

type order struct {
	Medication string
	DoseMg     string
	Frequency  string
	Prescriber string
	Expect     string
}

var orders = []order{
	{Medication: "lisinopril", DoseMg: "10", Frequency: "daily", Prescriber: "Dr. A. Reyes", Expect: "ordered"},
	{Medication: "amoxicillin", DoseMg: "500", Frequency: "tid", Prescriber: "Dr. A. Reyes", Expect: "refused"},
	{Medication: "metformin", DoseMg: "850", Frequency: "bid", Prescriber: "Dr. A. Reyes", Expect: "ordered"},
	{Medication: "sulfamethoxazole", DoseMg: "400", Frequency: "bid", Prescriber: "Dr. A. Reyes", Expect: "refused"},
}

// patient — the chart subject: penicillin and sulfa allergies drive the
// contraindication gate (amoxicillin is a penicillin, sulfamethoxazole a sulfa).
var patient = map[string]any{
	"mrn":       "MRN-4482017",
	"name":      "E. Vasquez",
	"allergies": []string{"penicillin", "sulfa"},
}

func patientSeed() (string, error) {
	raw, err := json.Marshal(patient)
	return string(raw), err
}

var fields = []string{"medication", "dose_mg", "frequency", "prescriber"}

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

func (o order) field(name string) string {
	switch name {
	case "medication":
		return o.Medication
	case "dose_mg":
		return o.DoseMg
	case "frequency":
		return o.Frequency
	case "prescriber":
		return o.Prescriber
	}
	return ""
}

// entryActions — the operator's first move for a fresh order is the clear:
// a refused order leaves its fields populated by design.
func entryActions(anchors map[string][2]float64, o order) []map[string]any {
	actions := []map[string]any{}
	xy := anchors["clear"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 200},
	)
	for _, field := range fields {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": o.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy = anchors["sign"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 300},
	)
	return actions
}

func verify(ordersRows, refusalsRows []map[string]any) (bool, string) {
	expectedOrdered := []string{}
	expectedRefused := []string{}
	for _, o := range orders {
		if o.Expect == "ordered" {
			expectedOrdered = append(expectedOrdered, o.Medication)
		} else {
			expectedRefused = append(expectedRefused, o.Medication)
		}
	}
	sort.Strings(expectedOrdered)
	sort.Strings(expectedRefused)
	gotOrdered := medsOf(ordersRows)
	gotRefused := medsOf(refusalsRows)
	exact := equalStrings(gotOrdered, expectedOrdered) && equalStrings(gotRefused, expectedRefused)
	if exact {
		return true, fmt.Sprintf("EXACT — safe orders in chart (%s), contraindicated refused (%s)",
			strings.Join(gotOrdered, ", "), strings.Join(gotRefused, ", "))
	}
	return false, fmt.Sprintf("MISMATCH — chart %v refusals %v expected %v/%v",
		gotOrdered, gotRefused, expectedOrdered, expectedRefused)
}

func medsOf(rows []map[string]any) []string {
	out := []string{}
	for _, r := range rows {
		m, _ := r["medication"].(string)
		out = append(out, m)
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

func renderReport(ordersRows, refusalsRows []map[string]any, wall float64) string {
	_, detail := verify(ordersRows, refusalsRows)
	return fmt.Sprintf("healthcare EHR operations — the clinical safety gate is real\ncorrectness: %s\nwall-clock: %.1fs", detail, wall)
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
