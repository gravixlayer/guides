// Faithful fakes mirror the portal's data contract — claims rows, download
// entries, and the authenticated-state signal an imported profile produces.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

var fakeRows = []claimRow{
	{ID: "CLM-1001", Member: "MBR-4471", Service: "2026-11-02", Amount: "1240.00", Status: "paid"},
	{ID: "CLM-1002", Member: "MBR-8830", Service: "2026-11-04", Amount: "318.50", Status: "paid"},
	{ID: "CLM-1003", Member: "MBR-2210", Service: "2026-11-05", Amount: "2100.00", Status: "denied"},
	{ID: "CLM-1004", Member: "MBR-9904", Service: "2026-11-08", Amount: "740.25", Status: "in-review"},
	{ID: "CLM-1005", Member: "MBR-4471", Service: "2026-11-09", Amount: "89.99", Status: "paid"},
	{ID: "CLM-1006", Member: "MBR-5518", Service: "2026-11-11", Amount: "412.00", Status: "in-review"},
}

type fakeMachine struct {
	downloadsListing []downloadEntry
}

func (f *fakeMachine) id() string { return "fake" }
func (f *fakeMachine) writeFile(path, content string) error { return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error) {
	return cmdResult{success: true}, nil
}
func (f *fakeMachine) browserOpen() (string, error)              { return "b1", nil }
func (f *fakeMachine) browserClose(browserID string) error       { return nil }
func (f *fakeMachine) browserNavigate(browserID, url string) error { return nil }
func (f *fakeMachine) browserFill(browserID, selector, text string) error { return nil }
func (f *fakeMachine) browserClick(browserID, selector string) error      { return nil }
func (f *fakeMachine) browserStorageImport(browserID string, state map[string]any) error {
	return nil
}
func (f *fakeMachine) browserStorageExport(browserID string) (map[string]any, error) {
	return map[string]any{"cookies": []any{map[string]any{"name": "session"}}}, nil
}
func (f *fakeMachine) browserEvaluate(browserID, expression string) (any, error) {
	if strings.Contains(expression, "rows") {
		payload, _ := json.Marshal(map[string]any{"user": "billing@example.com", "rows": fakeRows})
		return string(payload), nil
	}
	return "", nil
}
func (f *fakeMachine) browserDownloads(browserID, waitName string, timeoutMs int) ([]downloadEntry, error) {
	if f.downloadsListing != nil {
		return f.downloadsListing, nil
	}
	return []downloadEntry{{Filename: waitName, State: "completed", Bytes: 1180}}, nil
}
func (f *fakeMachine) kill() error { return nil }

func TestFixtureCarriesExpectedTruth(t *testing.T) {
	for _, cid := range []string{"CLM-1001", "CLM-1002", "CLM-1003", "CLM-1004", "CLM-1005", "CLM-1006"} {
		if !strings.Contains(portalSource, cid) {
			t.Errorf("fixture must carry %s", cid)
		}
	}
	if len(expectedFinalized) != 4 || len(expectedInReview) != 2 {
		t.Error("expected truth shape wrong")
	}
	if expectedPaidTotal != 1648.49 {
		t.Error("the honest math: 1240.00 + 318.50 + 89.99 = 1648.49")
	}
	if !strings.Contains(portalSource, "Content-Disposition") {
		t.Error("EOBs must be real attachment downloads")
	}
	if !strings.Contains(portalSource, "application/pdf") {
		t.Error("EOBs must be PDFs")
	}
}

func TestPortalIsEmbedded(t *testing.T) {
	if !strings.Contains(portalSource, "Meridian Health Plan") {
		t.Error("portal fixture must be embedded via go:embed")
	}
	if !strings.Contains(portalSource, "serve_forever") {
		t.Error("portal must be a complete server")
	}
}

func TestReconciliationPartitionsExactly(t *testing.T) {
	rec, err := reconcile(&fakeMachine{}, map[string]any{"cookies": []any{}})
	if err != nil {
		t.Fatalf("reconcile: %v", err)
	}
	if !equalStrings(rec.finalized, expectedFinalized) {
		t.Errorf("finalized %v != %v", rec.finalized, expectedFinalized)
	}
	if !equalStrings(rec.inReview, expectedInReview) {
		t.Errorf("inReview %v != %v", rec.inReview, expectedInReview)
	}
	if !equalStrings(rec.denied, expectedDenied) {
		t.Errorf("denied %v != %v", rec.denied, expectedDenied)
	}
	if rec.paidTotal != expectedPaidTotal {
		t.Errorf("paidTotal %v != %v", rec.paidTotal, expectedPaidTotal)
	}
	if rec.loginEvents != 0 {
		t.Error("the reconciliation machine must never log in")
	}
}

func TestEveryFinalizedClaimYieldsEOB(t *testing.T) {
	rec, err := reconcile(&fakeMachine{}, map[string]any{"cookies": []any{}})
	if err != nil {
		t.Fatalf("reconcile: %v", err)
	}
	if len(rec.eobFiles) != len(expectedFinalized) {
		t.Fatalf("eob count %d != %d", len(rec.eobFiles), len(expectedFinalized))
	}
	for _, cid := range expectedFinalized {
		name := fmt.Sprintf("EOB-%s.pdf", cid)
		found := false
		for _, f := range rec.eobFiles {
			if f.Filename == name && f.Bytes > 0 {
				found = true
			}
		}
		if !found {
			t.Errorf("%s must have an EOB with bytes", cid)
		}
	}
}

func TestMissingDownloadFailsLoudly(t *testing.T) {
	_, err := reconcile(&fakeMachine{downloadsListing: []downloadEntry{}}, map[string]any{"cookies": []any{}})
	if err == nil || !strings.Contains(err.Error(), "never completed") {
		t.Error("silent reconciliation gaps are the failure mode — must fail loudly")
	}
}

func TestReportDeclaresExactMatch(t *testing.T) {
	rec := &reconciliation{
		finalized: expectedFinalized, inReview: expectedInReview, denied: expectedDenied,
		paidTotal: expectedPaidTotal,
		eobFiles:  []downloadEntry{{Filename: "EOB-CLM-1001.pdf", Bytes: 1180}},
	}
	out := renderReport(rec, 12.4)
	if !strings.Contains(out, "EXACT MATCH") {
		t.Error("report must declare exact match")
	}
	if !strings.Contains(out, "$1648.49") {
		t.Error("report must carry the reconciled total")
	}
	if !strings.Contains(out, "never touched the login form") {
		t.Error("report must carry the zero-login proof")
	}
}
