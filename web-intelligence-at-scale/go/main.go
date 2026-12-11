// Web intelligence at scale — Go port.
//
// Rendered-web extraction across a miniature web, exact segment verification —
// parallel crawl lanes.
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

//go:embed web.py
var webSource string

const webPort = 17000

var hosts = []string{
	"alpha-logistics.example", "bravo-retail.example", "charlie-fintech.example",
	"delta-health.example", "echo-manufacturing.example", "foxtrot-saas.example",
	"golf-education.example", "hotel-energy.example", "india-media.example",
	"juliet-insurance.example", "kilo-automotive.example", "lima-realestate.example",
}

const expectedTotalSites = 12

var expectedSegments = map[string]int{"react": 4, "php-legacy": 4, "jquery": 4, "static": 1}

const expectedDominant = "react"

// classify fingerprints the stack from rendered signals — the correlation
// logic under test.
func classify(generator string, scriptSrcs []string) []string {
	stack := []string{}
	anySrc := func(subs ...string) bool {
		for _, s := range scriptSrcs {
			for _, sub := range subs {
				if strings.Contains(s, sub) {
					return true
				}
			}
		}
		return false
	}
	if generator == "Nextcloud Pages" || anySrc("react") {
		stack = append(stack, "react")
	}
	if generator == "DrupalPress" || generator == "MoodlePress" || anySrc("drupal", "moodle") {
		stack = append(stack, "php-legacy")
	}
	if anySrc("jquery") {
		stack = append(stack, "jquery")
	}
	if len(stack) == 0 {
		stack = append(stack, "static")
	}
	return stack
}

type siteResult struct {
	Host       string   `json:"host"`
	Generator  string   `json:"generator"`
	ScriptSrcs []string `json:"script_srcs"`
	CTA        string   `json:"cta"`
	Stack      []string `json:"stack"`
}

// crawlSite reads the rendered DOM of one site and fingerprints the stack.
func crawlSite(m machine, browserID, host string) (siteResult, error) {
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/site/%s", webPort, host)); err != nil {
		return siteResult{}, err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('button.cta')", isTrue, 10000, "render"); err != nil {
		return siteResult{}, err
	}
	v, err := m.browserEvaluate(browserID, `JSON.stringify({
		generator: document.querySelector('meta[name=generator]')?.content || "",
		scriptSrcs: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
		cta: document.querySelector("button.cta")?.textContent || "",
	})`)
	if err != nil {
		return siteResult{}, err
	}
	raw, _ := v.(string)
	var parsed struct {
		Generator  string   `json:"generator"`
		ScriptSrcs []string `json:"scriptSrcs"`
		CTA        string   `json:"cta"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return siteResult{}, fmt.Errorf("parse site: %w", err)
	}
	return siteResult{
		Host: host, Generator: parsed.Generator, ScriptSrcs: parsed.ScriptSrcs,
		CTA: parsed.CTA, Stack: classify(parsed.Generator, parsed.ScriptSrcs),
	}, nil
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

// crawlLanes fans out hosts across parallel browser lanes on one machine.
func crawlLanes(m machine, laneCount int) ([]siteResult, error) {
	// partition hosts across lanes — each lane crawls its slice in sequence,
	// lanes run in parallel
	laneHosts := make([][]string, laneCount)
	for i, h := range hosts {
		laneHosts[i%laneCount] = append(laneHosts[i%laneCount], h)
	}
	results := []siteResult{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	errs := make([]error, laneCount)
	for lane := 0; lane < laneCount; lane++ {
		wg.Add(1)
		go func(lane int) {
			defer wg.Done()
			if len(laneHosts[lane]) == 0 {
				return
			}
			browserID, err := m.browserOpen()
			if err != nil {
				errs[lane] = err
				return
			}
			defer m.browserClose(browserID)
			for _, host := range laneHosts[lane] {
				r, err := crawlSite(m, browserID, host)
				if err != nil {
					errs[lane] = err
					return
				}
				mu.Lock()
				results = append(results, r)
				mu.Unlock()
			}
		}(lane)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	sort.Slice(results, func(i, j int) bool { return results[i].Host < results[j].Host })
	return results, nil
}

func verdict(sites []siteResult) (bool, map[string]int, string) {
	counts := map[string]int{}
	for _, s := range sites {
		for _, tag := range s.Stack {
			counts[tag]++
		}
	}
	dominant := "none"
	best := -1
	for tag, n := range counts {
		if n > best {
			best = n
			dominant = tag
		}
	}
	correct := len(sites) == expectedTotalSites &&
		counts["react"] == expectedSegments["react"] &&
		counts["php-legacy"] == expectedSegments["php-legacy"] &&
		counts["jquery"] == expectedSegments["jquery"] &&
		counts["static"] == expectedSegments["static"]
	return correct, counts, dominant
}

func renderReport(sites []siteResult, wallSeconds float64) string {
	correct, counts, dominant := verdict(sites)
	out := "web intelligence at scale — rendered extraction across a miniature web\n"
	out += fmt.Sprintf("sites crawled: %d — rendered DOM only, never the shell\n", len(sites))
	for _, s := range sites {
		out += fmt.Sprintf("  %s: %s\n", s.Host, strings.Join(s.Stack, "+"))
	}
	keys := []string{"react", "php-legacy", "jquery", "static"}
	parts := []string{}
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("%s %d", k, counts[k]))
	}
	out += fmt.Sprintf("segments: %s — dominant %s\n", strings.Join(parts, " · "), dominant)
	if correct && dominant == expectedDominant {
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
