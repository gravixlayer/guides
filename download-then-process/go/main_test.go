package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func python3Available(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 not available")
	}
}

func TestPortalServesLoginReportsAndDownloadLinks(t *testing.T) {
	python3Available(t)
	dir := t.TempDir()
	p := filepath.Join(dir, "portal.py")
	if err := os.WriteFile(p, []byte(portal), 0o644); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("python3", p)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	var login []byte
	for i := 0; i < 40; i++ {
		out, err := exec.Command("curl", "-sf", "http://127.0.0.1:8080/").Output()
		if err == nil {
			login = out
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if !strings.Contains(string(login), "Vendor Portal") {
		t.Fatal("portal never served the login page")
	}
	reportsPage, err := exec.Command("curl", "-sf", "http://127.0.0.1:8080/reports").Output()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range reports {
		if !strings.Contains(string(reportsPage), "/download/"+name) {
			t.Fatalf("reports page missing link to %s", name)
		}
	}
	csvBody, err := exec.Command("curl", "-sf", "http://127.0.0.1:8080/download/report-1.csv").Output()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(csvBody), "INV-1001") {
		t.Fatal("download missing seeded invoice rows")
	}
}

func TestAnalyzerCorrectOnFixtureData(t *testing.T) {
	python3Available(t)
	dir := t.TempDir()
	fixture := filepath.Join(dir, "r.csv")
	os.WriteFile(fixture, []byte("invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\nINV-2,acme,50.0,pending\n"), 0o644)
	analyzerPath := filepath.Join(dir, "analyze.py")
	os.WriteFile(analyzerPath, []byte(analyzer), 0o644)
	out, err := exec.Command("python3", analyzerPath, fixture).Output()
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if !strings.Contains(s, `"invoices": 2`) || !strings.Contains(s, `"total_amount": 150.0`) {
		t.Fatalf("analyzer output wrong:\n%s", s)
	}
}

type fakeMachine struct {
	rtID        string
	writes      []string
	killed      bool
	navSettled  bool
	curlSucceed bool
	downloads   []downloadEntry
	crashRunCmd bool
}

func newFake() *fakeMachine {
	m := &fakeMachine{rtID: "rt-fake", navSettled: true, curlSucceed: true}
	for _, name := range reports {
		m.downloads = append(m.downloads, downloadEntry{
			Filename: name, State: "completed", Path: "/home/user/Downloads/" + name, Bytes: 1200,
		})
	}
	return m
}

func (f *fakeMachine) id() string { return f.rtID }

func (f *fakeMachine) writeFile(path, content string) error {
	f.writes = append(f.writes, path)
	return nil
}

func (f *fakeMachine) readFile(path string) (string, error) {
	return "invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\n", nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error) {
	if f.crashRunCmd {
		return cmdResult{}, fmt.Errorf("boom")
	}
	if command == "curl" && !f.curlSucceed {
		return cmdResult{exitCode: 7}, nil
	}
	if command == "python3" && len(args) > 0 && strings.Contains(args[0], "analyze.py") {
		return cmdResult{stdout: `{"invoices": 120, "total_amount": 1.0, "by_status": {}, "by_vendor": {}}`, success: true}, nil
	}
	return cmdResult{success: true}, nil
}

func (f *fakeMachine) browserOpen(headless bool) (string, error) { return "br-1", nil }

func (f *fakeMachine) browserNavigate(browserID, url string) (bool, error) { return f.navSettled, nil }

func (f *fakeMachine) browserEvaluate(browserID, expression string) (any, error) {
	switch {
	case strings.Contains(expression, "querySelectorAll"):
		return float64(len(reports)), nil
	case strings.Contains(expression, "location.pathname"):
		return "/reports", nil
	case strings.Contains(expression, ".value"):
		return "demo-password", nil
	}
	return true, nil
}

func (f *fakeMachine) browserFill(browserID string, target elementTarget, text string) error { return nil }

func (f *fakeMachine) browserClick(browserID string, target elementTarget) error { return nil }

func (f *fakeMachine) browserDownloads(browserID, waitName string, timeoutMS int) ([]downloadEntry, error) {
	out := []downloadEntry{}
	for _, d := range f.downloads {
		if d.Filename == waitName {
			out = append(out, d)
		}
	}
	return out, nil
}

func (f *fakeMachine) kill() error {
	f.killed = true
	return nil
}

func TestEndToEndFakeSigninDownloadsArtifactsKill(t *testing.T) {
	fake := newFake()
	dir := t.TempDir()
	summary, err := execute(fake, dir)
	if err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(summary, `"invoices": 120`) {
		t.Fatalf("summary missing invoice count:\n%s", summary)
	}
	for _, name := range append([]string{"summary.json"}, reports...) {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Fatalf("artifact %s missing", name)
		}
	}
	if !fake.killed {
		t.Fatal("machine leaked")
	}
	joined := strings.Join(fake.writes, ",")
	if !strings.Contains(joined, "portal.py") || !strings.Contains(joined, "analyze.py") {
		t.Fatalf("expected portal and analyzer uploads, got %v", fake.writes)
	}
}

func TestSigninRejectsUnsettledNavigation(t *testing.T) {
	fake := newFake()
	fake.navSettled = false
	if err := signIn(fake, "br-1"); err == nil || !strings.Contains(err.Error(), "did not settle") {
		t.Fatalf("expected unsettled-navigation error, got %v", err)
	}
}

func TestDownloadRejectsWhenNoCompletedEntry(t *testing.T) {
	fake := newFake()
	fake.downloads = nil
	if _, err := download(fake, "br-1", "report-1.csv"); err == nil || !strings.Contains(err.Error(), "did not complete") {
		t.Fatalf("expected incomplete-download error, got %v", err)
	}
}

func TestCrashedStepStillDestroysMachine(t *testing.T) {
	fake := newFake()
	fake.crashRunCmd = true
	execute(fake, t.TempDir())
	if !fake.killed {
		t.Fatal("machine leaked on crash path")
	}
}

func TestStartPortalFailsLoudlyWhenProbeNeverPasses(t *testing.T) {
	fake := newFake()
	fake.curlSucceed = false
	if err := startPortal(fake); err == nil || !strings.Contains(err.Error(), "portal did not start") {
		t.Fatalf("expected portal-start failure, got %v", err)
	}
}
