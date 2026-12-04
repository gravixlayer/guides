// Data analysis beyond the context window — the agent never reads the
// dataset; it writes code against it, only computed results come back.
// Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const generatorScript = `import csv, random, sys
random.seed(42)
rows = int(sys.argv[1])
regions = ["north", "south", "east", "west"]
weights = [0.45, 0.1, 0.25, 0.2]
with open("/workspace/data/events.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["region", "month", "units", "revenue"])
    for i in range(rows):
        region = random.choices(regions, weights)[0]
        month = random.randint(1, 12)
        units = random.randint(1, 40)
        revenue = round(units * random.uniform(9.5, 120.0), 2)
        w.writerow([region, month, units, revenue])
print(f"{rows} rows written")
`

const probeScript = `import csv, json
with open("/workspace/data/events.csv") as f:
    r = csv.DictReader(f)
    cols = r.fieldnames
    rows = sum(1 for _ in r)
print(json.dumps({"columns": cols, "rows": rows}))
`

const analyzeScript = `import csv, json
from collections import defaultdict
rev = defaultdict(float)
units = defaultdict(int)
monthly = defaultdict(float)
with open("/workspace/data/events.csv") as f:
    for row in csv.DictReader(f):
        rev[row["region"]] += float(row["revenue"])
        units[row["region"]] += int(row["units"])
        monthly[row["month"]] += float(row["revenue"])
total = sum(rev.values())
report = {
    "revenue_by_region": {k: round(v, 2) for k, v in sorted(rev.items(), key=lambda kv: -kv[1])},
    "share_of_top_region": round(max(rev.values()) / total, 4),
    "units_by_region": dict(sorted(units.items())),
    "peak_month": max(monthly, key=monthly.get),
    "total_revenue": round(total, 2),
}
open("/workspace/data/report.json", "w").write(json.dumps(report, indent=2))
print(json.dumps({"total_revenue": report["total_revenue"], "share_of_top_region": report["share_of_top_region"]}))
`

func parseArgs(argv []string) (int, error) {
	n := 200000
	for i, a := range argv {
		if a == "--rows" && i+1 < len(argv) {
			fmt.Sscanf(argv[i+1], "%d", &n)
		}
	}
	if n < 1000 || n > 2000000 {
		return 0, fmt.Errorf("invalid --rows (1000-2000000)")
	}
	return n, nil
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type analysisResult struct {
	columns      []string
	rowCount     int
	report       map[string]any
	reportJSON   string
	datasetBytes int
	contextBytes int
	seconds      float64
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// analyze generates in-guest, probes schema, computes, reads back only the
// report. The byte ledger is the evidence.
func analyze(m machine, rows int) (analysisResult, error) {
	started := time.Now()
	contextBytes := 0
	if _, err := m.runCmd("sh", []string{"-c", "mkdir -p /workspace/data"}, 15); err != nil {
		return analysisResult{}, err
	}
	for name, content := range map[string]string{"generate.py": generatorScript, "probe.py": probeScript, "analyze.py": analyzeScript} {
		if err := m.writeFile("/workspace/data/"+name, content); err != nil {
			return analysisResult{}, err
		}
	}
	gen, err := m.runCmd("python3", []string{"/workspace/data/generate.py", strconv.Itoa(rows)}, 300)
	if err != nil {
		return analysisResult{}, err
	}
	if !gen.success {
		return analysisResult{}, fmt.Errorf("generation failed: %s", tail(gen.stderr, 300))
	}
	size, err := m.runCmd("sh", []string{"-c", "stat -c%s /workspace/data/events.csv"}, 15)
	if err != nil {
		return analysisResult{}, err
	}
	datasetBytes, err := strconv.Atoi(strings.TrimSpace(size.stdout))
	if err != nil {
		return analysisResult{}, fmt.Errorf("dataset size unreadable: %w", err)
	}
	probe, err := m.runCmd("python3", []string{"/workspace/data/probe.py"}, 60)
	if err != nil {
		return analysisResult{}, err
	}
	if !probe.success {
		return analysisResult{}, fmt.Errorf("probe failed: %s", tail(probe.stderr, 300))
	}
	contextBytes += len(probe.stdout)
	var meta struct {
		Columns []string `json:"columns"`
		Rows    int      `json:"rows"`
	}
	if err := json.Unmarshal([]byte(probe.stdout), &meta); err != nil {
		return analysisResult{}, fmt.Errorf("probe output unreadable: %w", err)
	}
	agg, err := m.runCmd("python3", []string{"/workspace/data/analyze.py"}, 120)
	if err != nil {
		return analysisResult{}, err
	}
	if !agg.success {
		return analysisResult{}, fmt.Errorf("analysis failed: %s", tail(agg.stderr, 300))
	}
	contextBytes += len(agg.stdout)
	reportOut, err := m.runCmd("sh", []string{"-c", "cat /workspace/data/report.json"}, 15)
	if err != nil {
		return analysisResult{}, err
	}
	contextBytes += len(reportOut.stdout)
	var report map[string]any
	if err := json.Unmarshal([]byte(reportOut.stdout), &report); err != nil {
		return analysisResult{}, fmt.Errorf("report unreadable: %w", err)
	}
	return analysisResult{
		columns:      meta.Columns,
		rowCount:     meta.Rows,
		report:       report,
		reportJSON:   reportOut.stdout,
		datasetBytes: datasetBytes,
		contextBytes: contextBytes,
		seconds:      time.Since(started).Seconds(),
	}, nil
}

func renderLedger(r analysisResult) string {
	return strings.Join([]string{
		fmt.Sprintf("dataset: %s rows, %.1fMB — generated inside the machine, never transferred", comma(r.rowCount), float64(r.datasetBytes)/1e6),
		fmt.Sprintf("context: %.1fKB total — schema probe + aggregates + final report", float64(r.contextBytes)/1e3),
		fmt.Sprintf("compression: %.0fx — what a context window would have paid vs what it did", float64(r.datasetBytes)/float64(r.contextBytes)),
		fmt.Sprintf("columns: %s", strings.Join(r.columns, ", ")),
		fmt.Sprintf("analysis time: %.1fs including machine creation", r.seconds),
	}, "\n")
}

func comma(n int) string {
	s := strconv.Itoa(n)
	out := ""
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out += ","
		}
		out += string(c)
	}
	return out
}
