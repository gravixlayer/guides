// Workflow automation code-steps: sandboxed steps inside a pipeline.
// Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
)

var steps = map[string]string{
	"ingest": `import json
orders = [
  {"id": "ORD-1", "sku": "widget", "qty": 5, "unit_price": 12.0},
  {"id": "ORD-2", "sku": "gadget", "qty": 2, "unit_price": 34.0},
  {"id": "ORD-3", "sku": "doohickey", "qty": 0, "unit_price": 56.0},
  {"id": "ORD-4", "sku": "widget", "qty": 11, "unit_price": 12.0},
]
json.dump({"orders": orders}, open("/workspace/state/out.json", "w"))
print(f"ingested {len(orders)} orders")`,
	"enrich": `import json
data = json.load(open("/workspace/state/in.json"))
for o in data["orders"]:
    o["total"] = round(o["qty"] * o["unit_price"], 2)
    o["size"] = "bulk" if o["qty"] >= 10 else "standard"
json.dump(data, open("/workspace/state/out.json", "w"))
print(f"enriched {len(data['orders'])} orders")`,
	"validate": `import json
data = json.load(open("/workspace/state/in.json"))
valid = [o for o in data["orders"] if o["qty"] > 0]
rejected = [o["id"] for o in data["orders"] if o["qty"] <= 0]
out = {"orders": valid, "rejected": rejected}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"validated: {len(valid)} pass, {len(rejected)} rejected")`,
	"publish": `import json
data = json.load(open("/workspace/state/in.json"))
total = round(sum(o["total"] for o in data["orders"]), 2)
out = {"published_orders": len(data["orders"]), "published_total": total, "rejected": data["rejected"]}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"published {out['published_orders']} orders totaling {total}")`,
}

var pipeline = []string{"ingest", "enrich", "validate", "publish"}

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

type stepResult struct {
	step     string
	log      string
	stateOut map[string]any
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// runStep runs one pipeline step in its own isolated machine.
func runStep(stepName string, stateIn map[string]any, createMachine func() (machine, error)) (stepResult, error) {
	code, ok := steps[stepName]
	if !ok {
		return stepResult{}, fmt.Errorf("unknown step: %s", stepName)
	}
	m, err := createMachine()
	if err != nil {
		return stepResult{}, err
	}
	defer m.kill() //nolint:errcheck

	if _, err := m.runCmd("mkdir", []string{"-p", "/workspace/state"}, 15); err != nil {
		return stepResult{}, err
	}
	if err := m.writeFile("/workspace/state/step.py", code); err != nil {
		return stepResult{}, err
	}
	if stateIn != nil {
		body, err := json.Marshal(stateIn)
		if err != nil {
			return stepResult{}, err
		}
		if err := m.writeFile("/workspace/state/in.json", string(body)); err != nil {
			return stepResult{}, err
		}
	} else {
		if _, err := m.runCmd("rm", []string{"-f", "/workspace/state/in.json"}, 10); err != nil {
			return stepResult{}, err
		}
	}
	run, err := m.runCmd("python3", []string{"/workspace/state/step.py"}, 60)
	if err != nil {
		return stepResult{}, err
	}
	if !run.success {
		return stepResult{}, fmt.Errorf("step %s failed: %s", stepName, tail(run.stderr, 300))
	}
	out, err := m.runCmd("cat", []string{"/workspace/state/out.json"}, 15)
	if err != nil {
		return stepResult{}, err
	}
	var stateOut map[string]any
	if err := json.Unmarshal([]byte(out.stdout), &stateOut); err != nil {
		return stepResult{}, fmt.Errorf("step %s state unreadable: %w", stepName, err)
	}
	return stepResult{step: stepName, log: strings.TrimSpace(run.stdout), stateOut: stateOut}, nil
}

// runPipeline threads state through isolated steps in order.
func runPipeline(createMachine func() (machine, error)) ([]stepResult, error) {
	results := []stepResult{}
	var state map[string]any
	for _, step := range pipeline {
		result, err := runStep(step, state, createMachine)
		if err != nil {
			return results, err
		}
		results = append(results, result)
		state = result.stateOut
	}
	return results, nil
}

func renderReport(results []stepResult, wallSeconds float64) string {
	lines := []string{fmt.Sprintf("pipeline: %d steps, each in its own isolated machine", len(results))}
	for _, r := range results {
		lines = append(lines, fmt.Sprintf("  %s: %s", r.step, r.log))
	}
	final := results[len(results)-1].stateOut
	rejected, _ := final["rejected"].([]any)
	ids := []string{}
	for _, r := range rejected {
		ids = append(ids, fmt.Sprint(r))
	}
	lines = append(lines, fmt.Sprintf("final state: %v orders published totaling $%v, rejected: %s",
		final["published_orders"], final["published_total"], strings.Join(ids, ", ")))
	lines = append(lines, fmt.Sprintf("wall-clock: %.1fs", wallSeconds))
	return strings.Join(lines, "\n")
}
