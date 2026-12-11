// Ad verification & brand safety — Go port.
//
// What real users actually see: ads materialize only in a real browser,
// placements and adjacency verified exactly.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

//go:embed publisher.py
var publisherSource string

const portalPort = 21000
const brand = "northbeam-cloud.example"

const (
	expectedTotalAds         = 3
	expectedBrandPlacements  = 2
	expectedBrandViolations  = 1
	expectedViolatingAdID    = "ad-3"
)

type placement struct {
	AdID       string `json:"adId"`
	Advertiser string `json:"advertiser"`
	Adjacent   string `json:"adjacent"`
}

type verifyResult struct {
	Placements      []placement
	BrandPlacements int
	Violations      []placement
}

// verifyPlacements renders the page like a user and reads the ads that
// actually materialize — the control proves they exist only in a real browser.
func verifyPlacements(m machine, browserID string) (verifyResult, error) {
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/article", portalPort)); err != nil {
		return verifyResult{}, err
	}
	if err := pollEval(m, browserID, "document.querySelectorAll('.ad-slot').length",
		func(v any) bool {
			n, _ := v.(float64)
			return n > 0
		}, 10000, "ad materialization — content exists only in a real browser"); err != nil {
		return verifyResult{}, err
	}
	v, err := m.browserEvaluate(browserID, `JSON.stringify(
		[...document.querySelectorAll(".ad-slot")].map((el) => ({
			adId: el.dataset.adId, advertiser: el.dataset.advertiser, adjacent: el.dataset.adjacent,
		}))
	)`)
	if err != nil {
		return verifyResult{}, err
	}
	raw, _ := v.(string)
	var placements []placement
	if err := json.Unmarshal([]byte(raw), &placements); err != nil {
		return verifyResult{}, fmt.Errorf("parse placements: %w", err)
	}
	result := verifyResult{Placements: placements}
	for _, p := range placements {
		if p.Advertiser == brand {
			result.BrandPlacements++
			if p.Adjacent == "violating-content" {
				result.Violations = append(result.Violations, p)
			}
		}
	}
	return result, nil
}

func isCorrect(result verifyResult, shellClean bool) bool {
	return len(result.Placements) == expectedTotalAds &&
		result.BrandPlacements == expectedBrandPlacements &&
		len(result.Violations) == expectedBrandViolations &&
		len(result.Violations) > 0 && result.Violations[0].AdID == expectedViolatingAdID &&
		shellClean
}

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

func renderReport(result verifyResult, shellClean bool, wallSeconds float64) string {
	control := "served the clean shell — evasion reproduced"
	if !shellClean {
		control = "SAW THE ADS — fixture broken"
	}
	out := "ad verification & brand safety — what real users actually see\n"
	out += fmt.Sprintf("control (plain HTTP client): %s\n", control)
	out += fmt.Sprintf("placements materialized in the browser: %d\n", len(result.Placements))
	for _, p := range result.Placements {
		out += fmt.Sprintf("  %s: %s adjacent-to=%s\n", p.AdID, p.Advertiser, p.Adjacent)
	}
	violating := []string{}
	for _, v := range result.Violations {
		violating = append(violating, v.AdID)
	}
	out += fmt.Sprintf("brand safety: %s in %d placements, %d violation(s) — %s\n",
		brand, result.BrandPlacements, len(result.Violations), strings.Join(violating, ", "))
	if isCorrect(result, shellClean) {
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
