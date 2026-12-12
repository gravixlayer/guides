// Insurance multi-carrier submission — Go port.
//
// One application, three carriers, parallel quotes — the best bound only after
// broker approval through the native approval primitive.
// Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 14000

type application struct {
	Name        string
	Vehicles    int
	Drivers     int
	Years       int
	Cargo       string
	Radius      int
	PriorClaims int
	PriorLoss   int
}

var appData = application{
	Name: "Redline Freight LLC", Vehicles: 42, Drivers: 51, Years: 8,
	Cargo: "general freight", Radius: 500, PriorClaims: 1, PriorLoss: 18500,
}

var expectedQuotes = map[string]int{"meridian": 54432, "cascade": 52380, "heartland": 60500}

const expectedBest = "cascade"

type carrierSpec struct {
	password string
	fields   []string
}

var carriers = map[string]carrierSpec{
	"meridian": {password: "meridian-pass",
		fields: []string{"applicant_name", "fleet_count", "driver_count", "years_in_business", "cargo_type", "operating_radius", "prior_claim_count", "prior_loss_total"}},
	"cascade": {password: "cascade-pass",
		fields: []string{"company", "vehicles", "drivers", "established", "commodity", "radius", "claims", "losses"}},
	"heartland": {password: "heartland-pass",
		fields: []string{"insured", "power_units", "operators", "since", "hauled", "range_miles", "claim_history", "loss_history"}},
}

var carrierOrder = []string{"meridian", "cascade", "heartland"}

func appValues() []string {
	return []string{
		appData.Name, fmt.Sprint(appData.Vehicles), fmt.Sprint(appData.Drivers), fmt.Sprint(appData.Years),
		appData.Cargo, fmt.Sprint(appData.Radius), fmt.Sprint(appData.PriorClaims), fmt.Sprint(appData.PriorLoss),
	}
}

type boundResult struct {
	Policy  string
	Premium int
}

// bootstrap deploys and readiness-checks the portal fixture on one worker machine.
func bootstrap(m machine, carrier string) error {
	if err := m.writeFile("/workspace/portal.py", portalSource); err != nil {
		return fmt.Errorf("write portal: %w", err)
	}
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"}, 15); err != nil {
		return err
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/%s/login", portalPort, carrier)}, 60)
	if err != nil {
		return err
	}
	if !ready.success {
		return fmt.Errorf("portal never became ready on worker for %s", carrier)
	}
	return nil
}

// signInAndQuote authenticates and completes one carrier's application form —
// the same facts mapped into that carrier's own field names.
func signInAndQuote(m machine, browserID, carrier string) (int, error) {
	spec := carriers[carrier]
	base := fmt.Sprintf("http://127.0.0.1:%d/%s", portalPort, carrier)
	if err := m.browserNavigate(browserID, base+"/login"); err != nil {
		return 0, err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')", isTrue, 10000, "login render"); err != nil {
		return 0, err
	}
	if err := m.browserFill(browserID, "#user", "producer@example.com"); err != nil {
		return 0, err
	}
	if err := m.browserFill(browserID, "#password", spec.password); err != nil {
		return 0, err
	}
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { s, _ := v.(string); return s == spec.password }, 5000, "fill settling"); err != nil {
		return 0, err
	}
	if err := m.browserClick(browserID, "#signin"); err != nil {
		return 0, err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#appform')", isTrue, 10000, "application form render"); err != nil {
		return 0, err
	}
	values := appValues()
	for i, field := range spec.fields {
		if err := m.browserFill(browserID, "#"+field, values[i]); err != nil {
			return 0, err
		}
	}
	if err := m.browserClick(browserID, "#getquote"); err != nil {
		return 0, err
	}
	if err := pollEval(m, browserID, "document.getElementById('premium')?.textContent || ''",
		func(v any) bool {
			s, _ := v.(string)
			if s == "" {
				return false
			}
			for _, ch := range s {
				if ch < '0' || ch > '9' {
					return false
				}
			}
			return true
		}, 10000, "quote render"); err != nil {
		return 0, err
	}
	v, err := m.browserEvaluate(browserID, "document.getElementById('premium').textContent")
	if err != nil {
		return 0, err
	}
	s, _ := v.(string)
	var premium int
	if _, err := fmt.Sscanf(s, "%d", &premium); err != nil {
		return 0, fmt.Errorf("premium not numeric: %q", s)
	}
	return premium, nil
}

// quoteOneCarrier runs the whole per-carrier flow on one worker machine.
func quoteOneCarrier(m machine, carrier string) (int, error) {
	if err := bootstrap(m, carrier); err != nil {
		return 0, err
	}
	browserID, err := m.browserOpen()
	if err != nil {
		return 0, err
	}
	defer m.browserClose(browserID)
	return signInAndQuote(m, browserID, carrier)
}

// bindWithApproval runs the binding step — gated behind native approval. The
// machine parks inside approvalRequest until a broker resolves; only then
// does the click happen.
func bindWithApproval(m machine, carrier string, shared *sharedBrowser) (boundResult, error) {
	browserID, err := m.browserOpen()
	if err != nil {
		return boundResult{}, err
	}
	shared.set(browserID)
	defer m.browserClose(browserID)

	if _, err := signInAndQuote(m, browserID, carrier); err != nil {
		return boundResult{}, err
	}
	approval, err := m.browserApprovalRequest(browserID,
		fmt.Sprintf("bind %s at %s?", appData.Name, carrier), 120000)
	if err != nil {
		return boundResult{}, err
	}
	approved, _ := approval["approved"].(bool)
	resolved, _ := approval["resolved"].(bool)
	if !approved && !(resolved && approval["approved"] != false) {
		return boundResult{}, fmt.Errorf("binding not approved: %v", approval)
	}
	if err := m.browserClick(browserID, "#bind"); err != nil {
		return boundResult{}, err
	}
	if err := pollEval(m, browserID, "document.getElementById('policy-number')?.textContent || ''",
		func(v any) bool { s, _ := v.(string); return strings.Contains(s, "POL-") }, 10000, "bind confirmation"); err != nil {
		return boundResult{}, err
	}
	pv, err := m.browserEvaluate(browserID, "document.getElementById('policy-number').textContent")
	if err != nil {
		return boundResult{}, err
	}
	policy, _ := pv.(string)
	premv, err := m.browserEvaluate(browserID, "document.getElementById('bound-premium').textContent")
	if err != nil {
		return boundResult{}, err
	}
	prems, _ := premv.(string)
	var premium int
	fmt.Sscanf(prems, "%d", &premium)
	return boundResult{Policy: policy, Premium: premium}, nil
}

// sharedBrowser hands the binding browser id to the broker goroutine before
// the binding flow parks — exactly the TS/Python holder shape.
type sharedBrowser struct {
	mu sync.Mutex
	id string
}

func (s *sharedBrowser) set(id string) {
	s.mu.Lock()
	s.id = id
	s.mu.Unlock()
}

func (s *sharedBrowser) get() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.id
}

// runBinding binds with a live broker: the binding flow parks inside
// approvalRequest while a concurrent broker streams events and resolves the
// approval — Go channels and goroutines, the natural shape.
func runBinding(m machine, carrier string) (boundResult, error) {
	shared := &sharedBrowser{}
	type outcome struct {
		bound boundResult
		err   error
	}
	bindingCh := make(chan outcome, 1)
	brokerDone := make(chan error, 1)

	go func() {
		bound, err := bindWithApproval(m, carrier, shared)
		bindingCh <- outcome{bound, err}
	}()

	go func() {
		deadline := time.Now().Add(120 * time.Second)
		for shared.get() == "" && time.Now().Before(deadline) {
			time.Sleep(200 * time.Millisecond)
		}
		browserID := shared.get()
		if browserID == "" {
			brokerDone <- fmt.Errorf("binding browser never opened")
			return
		}
		// the typed event stream — the Go SDK filters frame noise internally,
		// so Recv yields only real events
		stream, err := m.browserEvents(browserID, 0, 25000)
		if err != nil {
			brokerDone <- err
			return
		}
		defer stream.Close()
		for time.Now().Before(deadline) {
			ev, err := stream.Recv()
			if err == io.EOF || err != nil {
				// page ended or stream closed — reopen chained from the last seq
				stream.Close()
				if time.Now().After(deadline) {
					break
				}
				stream, err = m.browserEvents(browserID, 0, 25000)
				if err != nil {
					brokerDone <- err
					return
				}
				continue
			}
			if approvalID, ok := ev.Detail["approval_id"].(string); ok && approvalID != "" {
				if err := m.browserApprovalResolve(browserID, approvalID, true); err != nil {
					brokerDone <- err
					return
				}
				fmt.Printf("  broker approved binding (%s)\n", approvalID)
				brokerDone <- nil
				return
			}
		}
		brokerDone <- fmt.Errorf("broker never saw the approval request")
	}()

	result := <-bindingCh
	if result.err != nil {
		return boundResult{}, result.err
	}
	return result.bound, nil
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

func verdict(quotes map[string]int, best string, bound boundResult) bool {
	return quotes["meridian"] == expectedQuotes["meridian"] &&
		quotes["cascade"] == expectedQuotes["cascade"] &&
		quotes["heartland"] == expectedQuotes["heartland"] &&
		best == expectedBest &&
		bound.Premium == expectedQuotes[expectedBest]
}

func renderReport(quotes map[string]int, best string, bound boundResult, wallSeconds float64) string {
	lo, hi := quotes["cascade"], quotes["cascade"]
	for _, q := range quotes {
		if q < lo {
			lo = q
		}
		if q > hi {
			hi = q
		}
	}
	out := "insurance multi-carrier submission — parallel quotes, approved binding\n"
	out += fmt.Sprintf("quotes: meridian $%d · cascade $%d · heartland $%d\n",
		quotes["meridian"], quotes["cascade"], quotes["heartland"])
	out += fmt.Sprintf("best: %s at $%d — spread $%d across carriers\n", best, quotes[best], hi-lo)
	out += fmt.Sprintf("bound after approval: %s at $%d\n", bound.Policy, bound.Premium)
	if verdict(quotes, best, bound) {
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
