// Supply chain carrier tracking — Go port.
//
// Batch lookup across carriers, one canonical vocabulary, exceptions escalated —
// parallel browser lanes.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 20000

type carrier struct {
	id        string
	field     string
	shipments []string
}

var carriers = []carrier{
	{id: "fastline", field: "pro_number", shipments: []string{"FL-8842", "FL-9107"}},
	{id: "blueroad", field: "ref", shipments: []string{"BR-3320", "BR-3455"}},
	{id: "summit", field: "tracking", shipments: []string{"SL-7781", "SL-7802"}},
}

var expectedNormalized = map[string]string{
	"FL-8842": "in_transit", "FL-9107": "out_for_delivery",
	"BR-3320": "in_transit", "BR-3455": "exception",
	"SL-7781": "at_terminal", "SL-7802": "exception",
}

const expectedExceptionCount = 2

// normalize is the normalization table — the domain knowledge, explicit and testable.
func normalize(raw string) string {
	s := strings.ToLower(raw)
	if strings.Contains(s, "exception") || strings.Contains(s, "appt required") || strings.Contains(s, "held") {
		return "exception"
	}
	if strings.Contains(s, "out for delivery") {
		return "out_for_delivery"
	}
	if strings.Contains(s, "destination terminal") {
		return "at_terminal"
	}
	if strings.Contains(s, "transit") || strings.Contains(s, "en route") || strings.Contains(s, "picked up") {
		return "in_transit"
	}
	return "unknown"
}

type trackResult struct {
	SID        string `json:"sid"`
	Carrier    string `json:"carrier"`
	RawStatus  string `json:"raw_status"`
	Normalized string `json:"normalized"`
}

// trackOne looks up one shipment on one carrier lane — the carrier's own
// vocabulary read back, then normalized into the canonical one.
func trackOne(m machine, browserID string, c carrier, sid string) (trackResult, error) {
	base := fmt.Sprintf("http://127.0.0.1:%d/%s", portalPort, c.id)
	if err := m.browserNavigate(browserID, base+"/track"); err != nil {
		return trackResult{}, err
	}
	if err := pollEval(m, browserID, "!!document.getElementById('tracking-input')", isTrue, 10000, "track form"); err != nil {
		return trackResult{}, err
	}
	if err := m.browserFill(browserID, "#tracking-input", sid); err != nil {
		return trackResult{}, err
	}
	if err := pollEval(m, browserID, "document.getElementById('tracking-input').value",
		func(v any) bool { s, _ := v.(string); return s == sid }, 5000, "input settling"); err != nil {
		return trackResult{}, err
	}
	if err := m.browserClick(browserID, "#lookup"); err != nil {
		return trackResult{}, err
	}
	if err := pollEval(m, browserID, "(document.getElementById('raw-status')||{}).textContent || ''",
		func(v any) bool { s, _ := v.(string); return len(s) > 2 }, 10000, "result render"); err != nil {
		return trackResult{}, err
	}
	v, err := m.browserEvaluate(browserID, `JSON.stringify({
		status: document.getElementById("raw-status")?.textContent || "",
		eta: document.getElementById("eta")?.textContent || "",
		location: document.getElementById("location")?.textContent || "",
	})`)
	if err != nil {
		return trackResult{}, err
	}
	rawJSON, _ := v.(string)
	var parsed struct {
		Status   string `json:"status"`
		ETA      string `json:"eta"`
		Location string `json:"location"`
	}
	if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
		return trackResult{}, fmt.Errorf("parse status: %w", err)
	}
	return trackResult{SID: sid, Carrier: c.id, RawStatus: parsed.Status, Normalized: normalize(parsed.Status)}, nil
}

func isTrue(v any) bool { b, _ := v.(bool); return b }

func pollEval(m machine, browserID, expression string, expect func(any) bool, timeoutMs int, label string) error {
	deadline := time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)
	var last any
	var lastErr error
	for time.Now().Before(deadline) {
		v, err := m.browserEvaluate(browserID, expression)
		if err != nil {
			lastErr = err
		} else {
			last = v
			if expect(v) {
				return nil
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	if lastErr != nil {
		return fmt.Errorf("%s: never observed expected state (last error: %v)", label, lastErr)
	}
	return fmt.Errorf("%s: never observed expected state (last: %v)", label, last)
}

// runLanes fans out one browser lane per carrier — parallel lookups on one machine.
func runLanes(m machine) ([]trackResult, error) {
	results := []trackResult{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	errs := make([]error, len(carriers))
	for i, c := range carriers {
		wg.Add(1)
		go func(i int, c carrier) {
			defer wg.Done()
			browserID, err := m.browserOpen()
			if err != nil {
				errs[i] = err
				return
			}
			defer m.browserClose(browserID)
			for _, sid := range c.shipments {
				r, err := trackOne(m, browserID, c, sid)
				if err != nil {
					errs[i] = err
					return
				}
				mu.Lock()
				results = append(results, r)
				mu.Unlock()
			}
		}(i, c)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	sort.Slice(results, func(i, j int) bool { return results[i].SID < results[j].SID })
	return results, nil
}

func verdict(results []trackResult) (bool, []trackResult) {
	correct := len(results) == 6
	for _, r := range results {
		if expectedNormalized[r.SID] != r.Normalized {
			correct = false
		}
	}
	exceptions := []trackResult{}
	for _, r := range results {
		if r.Normalized == "exception" {
			exceptions = append(exceptions, r)
		}
	}
	return correct && len(exceptions) == expectedExceptionCount, exceptions
}

func renderReport(results []trackResult, wallSeconds float64) string {
	correct, exceptions := verdict(results)
	out := "supply chain carrier tracking — batch lookup, one vocabulary, exceptions escalated\n"
	out += fmt.Sprintf("shipments tracked: %d across 3 carriers\n", len(results))
	for _, r := range results {
		out += fmt.Sprintf("  %s (%s): %q → %s\n", r.SID, r.Carrier, r.RawStatus, r.Normalized)
	}
	names := []string{}
	for _, e := range exceptions {
		names = append(names, e.SID)
	}
	out += fmt.Sprintf("exceptions needing humans: %s\n", strings.Join(names, ", "))
	if correct {
		out += "correctness vs fixture truth: EXACT MATCH\n"
	} else {
		out += "correctness vs fixture truth: MISMATCH\n"
	}
	out += fmt.Sprintf("wall-clock: %.1fs", wallSeconds)
	return out
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

