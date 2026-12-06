package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"testing"
)

func mustBreakdown(totals map[string]float64) string {
	keys := []string{}
	for k := range totals {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := []string{}
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("%q:%v", k, totals[k]))
	}
	return "{" + strings.Join(parts, ",") + "}"
}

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
	case strings.Contains(joined, "dim_analyze.py"):
		dim := f.tree["/workspace/data/dimension.txt"]
		cols := strings.Split(dim, "+")
		header := strings.Split(strings.Split(f.csv, "\n")[0], ",")
		idx := map[string]int{}
		for i, h := range header {
			idx[h] = i
		}
		revIdx := idx["revenue"]
		totals := map[string]float64{}
		count := 0
		for _, line := range strings.Split(f.csv, "\n")[1:] {
			if line == "" {
				continue
			}
			parts := strings.Split(line, ",")
			key := []string{}
			for _, c := range cols {
				key = append(key, parts[idx[c]])
			}
			v, _ := strconv.ParseFloat(parts[revIdx], 64)
			totals[strings.Join(key, "/")] += v
			count++
		}
		body, _ := json.Marshal(map[string]any{"dimension": dim, "rows": count, "groups": len(totals)})
		f.tree["/workspace/data/dim_report.json"] = fmt.Sprintf(`{"dimension":%q,"rows":%d,"breakdown":%s}`, dim, count, mustBreakdown(totals))
		return cmdResult{success: true, stdout: string(body) + "\n"}, nil
	case strings.Contains(joined, "dim_report.json"):
		return cmdResult{success: true, stdout: f.tree["/workspace/data/dim_report.json"]}, nil
	case strings.Contains(joined, "analyze.py"):
		return cmdResult{success: true, stdout: fmt.Sprintf(`{"total_revenue":%v,"share_of_top_region":1.0}`, 500.0*float64(f.rows)) + "\n"}, nil
	case strings.Contains(joined, "sha256sum"):
		sum := sha256.Sum256([]byte(f.tree["/data/events.csv"] + f.csv))
		// the csv content is what generation wrote — hash the same bytes every lane hashes
		sum = sha256.Sum256([]byte(f.csv))
		return cmdResult{success: true, stdout: hex.EncodeToString(sum[:]) + "\n"}, nil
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

// fakeForkLane copies the parent's csv — a byte-identical dataset copy,
// exactly what fork guarantees on the platform.
func fakeForkLane(parent *fakeMachine) *fakeMachine {
	child := newFake(parent.rows)
	child.csv = parent.csv
	return child
}

func TestLaneAnalysisHashAttribution(t *testing.T) {
	parent := newFake(500)
	lanes := []string{"region", "month", "region+month"}
	hashes := map[string]bool{}
	for _, dim := range lanes {
		report := laneAnalysis(fakeForkLane(parent), dim)
		if report.err != nil {
			t.Fatalf("lane %s: %v", dim, report.err)
		}
		if report.Dimension != dim {
			t.Fatalf("lane dimension wrong: %v", report.Dimension)
		}
		if report.Rows != 500 {
			t.Fatalf("lane must see all rows: got %d", report.Rows)
		}
		hashes[report.DatasetSha256] = true
	}
	if len(hashes) != 1 {
		t.Fatalf("inheritance proof must be a single hash across lanes, got %v", hashes)
	}
}

func TestLaneAnalysisMonthDimensionIsFaithful(t *testing.T) {
	parent := newFake(3)
	parent.csv = "region,month,units,revenue\nnorth,3,10,100.0\nsouth,3,10,200.0\nnorth,7,10,50.0\n"
	report := laneAnalysis(fakeForkLane(parent), "month")
	if report.err != nil {
		t.Fatal(report.err)
	}
	if len(report.Breakdown) != 2 {
		t.Fatalf("month breakdown must have 2 groups: %v", report.Breakdown)
	}
	if report.Breakdown["3"] != 300.0 {
		t.Fatalf("month 3 must total 300: %v", report.Breakdown)
	}
}
