package main

import (
	"fmt"
	"strings"
	"testing"
)

type fakeMachine struct {
	rows int
	csv  string
	tree map[string]string
}

func (f *fakeMachine) id() string { return "rt-1" }

func (f *fakeMachine) writeFile(path, content string) error {
	f.tree[path] = content
	return nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "mkdir"):
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "generate.py"):
		f.tree["/data/events.csv"] = f.csv
		return cmdResult{success: true, stdout: fmt.Sprintf("%d rows written\n", f.rows)}, nil
	case strings.Contains(joined, "stat -c%s"):
		return cmdResult{success: true, stdout: fmt.Sprintf("%d\n", len(f.csv))}, nil
	case strings.Contains(joined, "probe.py"):
		lines := len(strings.Split(f.csv, "\n")) - 2
		return cmdResult{success: true, stdout: fmt.Sprintf(`{"columns":["region","month","units","revenue"],"rows":%d}`+"\n", lines)}, nil
	case strings.Contains(joined, "analyze.py"):
		return cmdResult{success: true, stdout: fmt.Sprintf(`{"total_revenue":%v,"share_of_top_region":1.0}`, 500.0*float64(f.rows)) + "\n"}, nil
	case strings.Contains(joined, "report.json"):
		return cmdResult{success: true, stdout: fmt.Sprintf(`{"revenue_by_region":{"north":%v},"total_revenue":%v}`, 500.0*float64(f.rows), 500.0*float64(f.rows))}, nil
	}
	return cmdResult{success: true}, nil
}

func (f *fakeMachine) kill() error { return nil }

func newFake(rows int) *fakeMachine {
	return &fakeMachine{
		rows: rows,
		csv:  "region,month,units,revenue\n" + strings.Repeat("north,3,10,500.0\n", rows),
		tree: map[string]string{},
	}
}

func TestParseArgs(t *testing.T) {
	if n, err := parseArgs(nil); err != nil || n != 200000 {
		t.Fatalf("default: %d %v", n, err)
	}
	if n, err := parseArgs([]string{"--rows", "5000"}); err != nil || n != 5000 {
		t.Fatalf("explicit: %d %v", n, err)
	}
	if _, err := parseArgs([]string{"--rows", "10"}); err == nil {
		t.Fatal("expected rejection")
	}
}

func TestAnalyzeLedgerHonest(t *testing.T) {
	r, err := analyze(newFake(5000), 5000)
	if err != nil {
		t.Fatalf("analyze: %v", err)
	}
	if r.rowCount != 5000 {
		t.Fatalf("row count: %d", r.rowCount)
	}
	if r.datasetBytes < 50000 {
		t.Fatalf("dataset too small to prove the point: %d", r.datasetBytes)
	}
	if float64(r.contextBytes) > float64(r.datasetBytes)/100 {
		t.Fatalf("context claim false: %d vs %d", r.contextBytes, r.datasetBytes)
	}
	total, ok := r.report["total_revenue"].(float64)
	if !ok || total != 2500000.0 {
		t.Fatalf("report wrong: %v", r.report)
	}
}

func TestRenderLedger(t *testing.T) {
	out := renderLedger(analysisResult{
		columns: []string{"a"}, rowCount: 200000, report: map[string]any{},
		datasetBytes: 20_000_000, contextBytes: 4000, seconds: 42,
	})
	if !strings.Contains(out, "20.0MB") || !strings.Contains(out, "4.0KB") || !strings.Contains(out, "5000x") {
		t.Fatalf("dishonest ledger:\n%s", out)
	}
	if !strings.Contains(out, "200,000") {
		t.Fatalf("missing comma formatting:\n%s", out)
	}
}
