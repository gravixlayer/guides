// Healthcare claims reconciliation: sign in once, never again.
//
// Sign in exactly once, export the browser's portable auth state, and every
// subsequent run — on any machine — imports it and lands authenticated with
// zero re-login. The sign-in machine is destroyed mid-run, proving the state
// survives machine death. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

//go:embed portal.py
var portalSource string

const portalPort = 13000

// The reconciliation truth the fixture was built with — output is verified
// against this, never against itself.
var expectedFinalized = []string{"CLM-1001", "CLM-1002", "CLM-1003", "CLM-1005"}
var expectedInReview = []string{"CLM-1004", "CLM-1006"}
var expectedDenied = []string{"CLM-1003"}

const expectedPaidTotal = 1648.49 // 1240.00 + 318.50 + 89.99

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type downloadEntry struct {
	Filename string `json:"filename"`
	State    string `json:"state"`
	Bytes    int64  `json:"bytes"`
}

// machine is the testable boundary — the SDK adapter lives in sdk.go.
type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	browserOpen() (string, error)
	browserClose(browserID string) error
	browserNavigate(browserID, url string) error
	browserFill(browserID, selector, text string) error
	browserClick(browserID, selector string) error
	browserEvaluate(browserID, expression string) (any, error)
	browserDownloads(browserID, waitName string, timeoutMs int) ([]downloadEntry, error)
	browserStorageExport(browserID string) (map[string]any, error)
	browserStorageImport(browserID string, state map[string]any) error
	kill() error
}

func css(selector string) string { return selector }

func pollEval(m machine, browserID, expression string, expect func(any) bool, timeoutMs int, label string) error {
	deadline := time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)
	var last any
	for time.Now().Before(deadline) {
		v, err := m.browserEvaluate(browserID, expression)
		if err == nil {
			last = v
			if expect(v) {
				return nil
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	return fmt.Errorf("%s: never observed expected state (last: %v)", label, last)
}

func bootstrapPortal(m machine) error {
	if err := m.writeFile("/workspace/portal.py", portalSource); err != nil {
		return fmt.Errorf("write portal: %w", err)
	}
	// nohup-detached: the command returns, the portal persists
	if _, err := m.runCmd("sh", []string{"-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"}, 15); err != nil {
		return fmt.Errorf("start portal: %w", err)
	}
	ready, err := m.runCmd("curl", []string{
		"-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
		"-o", "/dev/null", fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)}, 60)
	if err != nil || !ready.success {
		return fmt.Errorf("portal never became ready")
	}
	return nil
}

// signInAndExport — phase 1: one machine, one sign-in, one storage-state export.
func signInAndExport(m machine) (map[string]any, error) {
	if err := bootstrapPortal(m); err != nil {
		return nil, err
	}
	browserID, err := m.browserOpen()
	if err != nil {
		return nil, fmt.Errorf("open browser: %w", err)
	}
	defer m.browserClose(browserID)

	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/login", portalPort)); err != nil {
		return nil, err
	}
	if err := pollEval(m, browserID, "!!document.querySelector('#user')",
		func(v any) bool { return v == true }, 10_000, "login form render"); err != nil {
		return nil, err
	}
	if err := m.browserFill(browserID, css("#user"), "billing@example.com"); err != nil {
		return nil, err
	}
	if err := m.browserFill(browserID, css("#password"), "correct-horse"); err != nil {
		return nil, err
	}
	// fills are async in the page — verify before submitting or the click races them
	if err := pollEval(m, browserID, "document.querySelector('#password').value",
		func(v any) bool { return v == "correct-horse" }, 5_000, "form fill"); err != nil {
		return nil, err
	}
	if err := m.browserClick(browserID, css("#signin")); err != nil {
		return nil, err
	}
	if err := pollEval(m, browserID, "(document.getElementById('signed-in-as')||{}).textContent || ''",
		func(v any) bool { return v == "billing@example.com" }, 10_000, "sign-in reaching claims"); err != nil {
		return nil, err
	}
	state, err := m.browserStorageExport(browserID)
	if err != nil {
		return nil, fmt.Errorf("storage export: %w", err)
	}
	if inner, ok := state["storage_state"].(map[string]any); ok {
		state = inner
	}
	if _, hasCookies := state["cookies"]; !hasCookies {
		if _, hasOrigins := state["origins"]; !hasOrigins {
			return nil, fmt.Errorf("storage export malformed: %v", state)
		}
	}
	return state, nil
}

type claimRow struct {
	ID      string `json:"id"`
	Member  string `json:"member"`
	Service string `json:"service"`
	Amount  string `json:"amount"`
	Status  string `json:"status"`
}

type reconciliation struct {
	claims      []claimRow
	finalized   []string
	inReview    []string
	denied      []string
	paidTotal   float64
	eobFiles    []downloadEntry
	loginEvents int
}

const rowsExpression = `JSON.stringify({
	user: (document.getElementById("signed-in-as")||{}).textContent || "",
	rows: [...document.querySelectorAll("tr.claim")].map((tr) => ({
		id: (tr.querySelector(".cid")||{}).textContent || "",
		member: (tr.querySelector(".member")||{}).textContent || "",
		service: (tr.querySelector(".service")||{}).textContent || "",
		amount: (tr.querySelector(".amount")||{}).textContent || "",
		status: (tr.querySelector(".status")||{}).textContent || "",
	})),
})`

// reconcile — phase 2: a fresh machine imports the state, zero login events.
func reconcile(m machine, storageState map[string]any) (*reconciliation, error) {
	if err := bootstrapPortal(m); err != nil {
		return nil, err
	}
	browserID, err := m.browserOpen()
	if err != nil {
		return nil, fmt.Errorf("open browser: %w", err)
	}
	defer m.browserClose(browserID)

	if err := m.browserStorageImport(browserID, storageState); err != nil {
		return nil, fmt.Errorf("storage import: %w", err)
	}
	// straight to the claims page — no login form anywhere in this phase
	if err := m.browserNavigate(browserID, fmt.Sprintf("http://127.0.0.1:%d/claims", portalPort)); err != nil {
		return nil, err
	}

	var rows []claimRow
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		v, err := m.browserEvaluate(browserID, rowsExpression)
		if err == nil {
			if raw, ok := v.(string); ok {
				var parsed struct {
					User string     `json:"user"`
					Rows []claimRow `json:"rows"`
				}
				if json.Unmarshal([]byte(raw), &parsed) == nil &&
					strings.Contains(parsed.User, "billing@example.com") && len(parsed.Rows) > 0 {
					rows = parsed.Rows
					break
				}
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("imported auth state never reached authenticated claims")
	}

	rec := &reconciliation{claims: rows, loginEvents: 0}
	paidCents := 0
	for _, c := range rows {
		switch c.Status {
		case "paid", "denied":
			rec.finalized = append(rec.finalized, c.ID)
		case "in-review":
			rec.inReview = append(rec.inReview, c.ID)
		}
		if c.Status == "denied" {
			rec.denied = append(rec.denied, c.ID)
		}
		if c.Status == "paid" {
			var dollars float64
			fmt.Sscanf(c.Amount, "%f", &dollars)
			paidCents += int(dollars*100 + 0.5)
		}
	}
	rec.paidTotal = float64(paidCents) / 100

	// download every finalized claim's EOB through the downloads API
	for _, cid := range rec.finalized {
		if err := m.browserClick(browserID, css(fmt.Sprintf("a[href='/claims/%s/eob']", cid))); err != nil {
			return nil, err
		}
		name := fmt.Sprintf("EOB-%s.pdf", cid)
		entries, err := m.browserDownloads(browserID, name, 30_000)
		if err != nil {
			return nil, fmt.Errorf("downloads for %s: %w", cid, err)
		}
		var found *downloadEntry
		for i, e := range entries {
			if e.Filename == name && e.State == "completed" {
				found = &entries[i]
				break
			}
		}
		if found == nil {
			return nil, fmt.Errorf("EOB for %s never completed: %v", cid, entries)
		}
		rec.eobFiles = append(rec.eobFiles, *found)
	}
	return rec, nil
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

func renderReport(rec *reconciliation, wallSeconds float64) string {
	correct := equalStrings(rec.finalized, expectedFinalized) &&
		equalStrings(rec.inReview, expectedInReview) &&
		rec.paidTotal > expectedPaidTotal-0.005 && rec.paidTotal < expectedPaidTotal+0.005 &&
		equalStrings(rec.denied, expectedDenied)
	eobs := []string{}
	for _, f := range rec.eobFiles {
		eobs = append(eobs, fmt.Sprintf("%s (%d bytes)", f.Filename, f.Bytes))
	}
	verdict := "MISMATCH — reconciliation is wrong"
	if correct {
		verdict = "EXACT MATCH"
	}
	return strings.Join([]string{
		"healthcare claims reconciliation — durable auth state, zero re-login",
		"sign-in events: 1 total — the reconciliation machine never touched the login form",
		fmt.Sprintf("claims read: %d — finalized: %d, in-review deferred: %d", len(rec.claims), len(rec.finalized), len(rec.inReview)),
		fmt.Sprintf("reconciled: paid total $%.2f across %d paid claims — denial flagged: %s", rec.paidTotal, len(rec.finalized)-len(rec.denied), strings.Join(rec.denied, ", ")),
		fmt.Sprintf("EOBs downloaded: %s", strings.Join(eobs, ", ")),
		fmt.Sprintf("correctness vs fixture truth: %s", verdict),
		fmt.Sprintf("wall-clock: %.1fs", wallSeconds),
	}, "\n")
}
