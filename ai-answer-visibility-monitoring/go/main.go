// AI answer visibility monitoring — Go port.
//
// Share of voice inside AI answers — content exists only after JavaScript runs.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"
)

//go:embed engine.py
var engineSource string

const enginePort = 16000
const brand = "northbeam-cloud.example"

var queries = []string{
	"best cloud sandbox for ai agents",
	"how do browser agents handle logins",
	"alternatives to manual invoice collection",
}

var expectedCitationsPerQuery = []int{3, 3, 2}

const (
	expectedBrandMentions = 2
	expectedShareOfVoice  = 2.0 / 3.0
)

type queryResult struct {
	Query      string
	AnswerText string
	Citations  []string
	BrandCited bool
}

// askEngine runs one query through the answer engine — reads what renders,
// not the shell.
func askEngine(m machine, browserID, query string) (queryResult, error) {
	u := fmt.Sprintf("http://127.0.0.1:%d/search?q=%s", enginePort, url.QueryEscape(query))
	if err := m.browserNavigate(browserID, u); err != nil {
		return queryResult{}, err
	}
	if err := pollEval(m, browserID, "document.getElementById('answer')?.textContent?.length || 0",
		func(v any) bool {
			n, _ := v.(float64)
			return n > 20
		}, 10000, "answer render — content exists only after JavaScript runs"); err != nil {
		return queryResult{}, err
	}
	v, err := m.browserEvaluate(browserID, `JSON.stringify({
		answer: document.getElementById("answer")?.textContent || "",
		citations: [...document.querySelectorAll("li.citation")].map((li) => li.textContent),
	})`)
	if err != nil {
		return queryResult{}, err
	}
	raw, _ := v.(string)
	var parsed struct {
		Answer    string   `json:"answer"`
		Citations []string `json:"citations"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return queryResult{}, fmt.Errorf("parse answer: %w", err)
	}
	brandCited := false
	for _, c := range parsed.Citations {
		if c == brand {
			brandCited = true
		}
	}
	return queryResult{
		Query: query, AnswerText: parsed.Answer, Citations: parsed.Citations, BrandCited: brandCited,
	}, nil
}

func verdict(results []queryResult) (bool, []int, int, float64) {
	perQuery := make([]int, len(results))
	mentions := 0
	for i, r := range results {
		perQuery[i] = len(r.Citations)
		if r.BrandCited {
			mentions++
		}
	}
	sov := 0.0
	if len(results) > 0 {
		sov = float64(mentions) / float64(len(results))
	}
	correct := len(perQuery) == len(expectedCitationsPerQuery)
	if correct {
		for i := range perQuery {
			if perQuery[i] != expectedCitationsPerQuery[i] {
				correct = false
			}
		}
	}
	if mentions != expectedBrandMentions {
		correct = false
	}
	if diff := sov - expectedShareOfVoice; diff > 1e-9 || diff < -1e-9 {
		correct = false
	}
	return correct, perQuery, mentions, sov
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

func renderReport(results []queryResult, shellHasAnswer bool, wallSeconds float64) string {
	correct, _, mentions, sov := verdict(results)
	control := "sees only the shell — content is JS-gated, as in production"
	if shellHasAnswer {
		control = "sees the answer — fixture broken"
	}
	out := "ai answer visibility monitoring — share of voice inside AI answers\n"
	out += fmt.Sprintf("control (plain HTTP client): %s\n", control)
	for _, r := range results {
		cited := "absent"
		if r.BrandCited {
			cited = "cited"
		}
		out += fmt.Sprintf("  %q — %d citations, brand %s\n", r.Query, len(r.Citations), cited)
	}
	out += fmt.Sprintf("share of voice: %d/%d = %.2f\n", mentions, len(results), sov)
	if correct && !shellHasAnswer {
		out += "correctness vs engine truth: EXACT MATCH\n"
	} else {
		out += "correctness vs engine truth: MISMATCH\n"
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

var _ = strings.TrimSpace
