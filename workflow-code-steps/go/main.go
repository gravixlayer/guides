// Workflow automation code-steps: sandboxed steps inside a pipeline.
// Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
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
	"audit": `import json
data = json.load(open("/workspace/state/in.json"))
by_sku = {}
for o in data["orders"]:
    by_sku[o["sku"]] = round(by_sku.get(o["sku"], 0) + o["total"], 2)
top = max(by_sku, key=by_sku.get)
out = {"revenue_by_sku": by_sku, "top_sku": top, "concentration": round(by_sku[top] / sum(by_sku.values()), 3)}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"audited: top sku {top} at {out['concentration']*100:.0f}% of revenue")`,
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
	step        string
	log         string
	stateOut    map[string]any
	branch      string
	stateSha256 string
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

// forkMachineFn forks base into count byte-identical child machines — the
// platform primitive containers do not have.
type forkMachineFn func(base machine, count int) ([]machine, error)

// branchResult is one parallel branch's step results plus the attestation
// hash of the state it inherited from the fork point.
type branchResult struct {
	results       []stepResult
	inheritedHash string
	err           error
}

// runBranch runs a branch's steps inside one machine — state is already on
// its disk, inherited byte-identically from the fork point. The sha256 is
// taken FIRST, before any step mutates the state — it attests the
// inheritance, not the branch's own outputs.
func runBranch(branchSteps []string, m machine) branchResult {
	hashOut, err := m.runCmd("sha256sum", []string{"/workspace/state/out.json"}, 10)
	if err != nil {
		return branchResult{err: err}
	}
	parts := strings.Fields(hashOut.stdout)
	if len(parts) == 0 {
		return branchResult{err: fmt.Errorf("inherited state hash unreadable")}
	}
	inheritedHash := parts[0]
	results := []stepResult{}
	for _, stepName := range branchSteps {
		code, ok := steps[stepName]
		if !ok {
			return branchResult{err: fmt.Errorf("unknown step: %s", stepName)}
		}
		if _, err := m.runCmd("cp", []string{"/workspace/state/out.json", "/workspace/state/in.json"}, 10); err != nil {
			return branchResult{err: err}
		}
		if err := m.writeFile("/workspace/state/step.py", code); err != nil {
			return branchResult{err: err}
		}
		run, err := m.runCmd("python3", []string{"/workspace/state/step.py"}, 60)
		if err != nil {
			return branchResult{err: err}
		}
		if !run.success {
			return branchResult{err: fmt.Errorf("branch step %s failed: %s", stepName, tail(run.stderr, 300))}
		}
		out, err := m.runCmd("cat", []string{"/workspace/state/out.json"}, 15)
		if err != nil {
			return branchResult{err: err}
		}
		var stateOut map[string]any
		if err := json.Unmarshal([]byte(out.stdout), &stateOut); err != nil {
			return branchResult{err: fmt.Errorf("branch step %s state unreadable: %w", stepName, err)}
		}
		results = append(results, stepResult{step: stepName, log: strings.TrimSpace(run.stdout), stateOut: stateOut})
	}
	return branchResult{results: results, inheritedHash: inheritedHash}
}

// runPipeline runs the linear head (ingest, enrich) in one machine, then
// forks that machine mid-pipeline: parallel branches inherit the
// intermediate state byte-identically, filesystem and all. The sha256 of
// the inherited state proves it.
func runPipeline(createMachine func() (machine, error), forkMachine forkMachineFn) ([]stepResult, error) {
	results := []stepResult{}
	headMachine, err := createMachine()
	if err != nil {
		return nil, err
	}
	defer headMachine.kill() //nolint:errcheck

	var state map[string]any
	for _, step := range []string{"ingest", "enrich"} {
		code := steps[step]
		if _, err := headMachine.runCmd("mkdir", []string{"-p", "/workspace/state"}, 15); err != nil {
			return nil, err
		}
		if state != nil {
			body, err := json.Marshal(state)
			if err != nil {
				return nil, err
			}
			if err := headMachine.writeFile("/workspace/state/in.json", string(body)); err != nil {
				return nil, err
			}
		}
		if err := headMachine.writeFile("/workspace/state/step.py", code); err != nil {
			return nil, err
		}
		run, err := headMachine.runCmd("python3", []string{"/workspace/state/step.py"}, 60)
		if err != nil {
			return nil, err
		}
		if !run.success {
			return nil, fmt.Errorf("step %s failed: %s", step, tail(run.stderr, 300))
		}
		out, err := headMachine.runCmd("cat", []string{"/workspace/state/out.json"}, 15)
		if err != nil {
			return nil, err
		}
		var stateOut map[string]any
		if err := json.Unmarshal([]byte(out.stdout), &stateOut); err != nil {
			return nil, fmt.Errorf("step %s state unreadable: %w", step, err)
		}
		results = append(results, stepResult{step: step, log: strings.TrimSpace(run.stdout), stateOut: stateOut})
		state = stateOut
	}

	// fork mid-pipeline: branches inherit /workspace/state byte-identically
	branches := [][]string{{"validate", "publish"}, {"audit"}}
	children, err := forkMachine(headMachine, len(branches)-1)
	if err != nil {
		return nil, err
	}
	defer func() {
		for _, c := range children {
			c.kill() //nolint:errcheck
		}
	}()
	machines := append([]machine{headMachine}, children...)

	branchResults := make([]branchResult, len(branches))
	var wg sync.WaitGroup
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			branchResults[i] = runBranch(branches[i], m)
		}(i, m)
	}
	wg.Wait()
	for _, br := range branchResults {
		if br.err != nil {
			return results, br.err
		}
	}
	for i, br := range branchResults {
		for _, r := range br.results {
			r.branch = strings.Join(branches[i], "/")
			r.stateSha256 = br.inheritedHash
			results = append(results, r)
		}
	}
	publishOut := branchResults[0].results[len(branchResults[0].results)-1].stateOut
	auditOut := branchResults[1].results[len(branchResults[1].results)-1].stateOut
	joined := map[string]any{}
	for k, v := range publishOut {
		joined[k] = v
	}
	joined["audit"] = auditOut
	results = append(results, stepResult{step: "__join__", stateOut: joined})
	return results, nil
}

func renderReport(results []stepResult, wallSeconds float64) string {
	lines := []string{"pipeline: linear head + forked parallel branches, each step in isolated machines"}
	for _, r := range results {
		if r.step == "__join__" {
			continue
		}
		label := r.step
		if r.branch != "" {
			label += " [branch " + r.branch + "]"
		}
		lines = append(lines, fmt.Sprintf("  %s: %s", label, r.log))
	}
	hashes := map[string]bool{}
	first := ""
	for _, r := range results {
		if r.stateSha256 != "" {
			short := r.stateSha256
			if len(short) > 16 {
				short = short[:16]
			}
			if first == "" {
				first = short
			}
			hashes[short] = true
		}
	}
	if len(hashes) > 0 {
		verdict := "IDENTICAL across branches"
		if len(hashes) != 1 {
			verdict = "MISMATCH — inheritance broken"
		}
		lines = append(lines, fmt.Sprintf("inherited state sha256 %s: %s…", verdict, first))
	}
	var final map[string]any
	for _, r := range results {
		if r.step == "__join__" {
			final = r.stateOut
		}
	}
	rejected, _ := final["rejected"].([]any)
	ids := []string{}
	for _, r := range rejected {
		ids = append(ids, fmt.Sprint(r))
	}
	lines = append(lines, fmt.Sprintf("final state: %v orders published totaling $%v, rejected: %s",
		final["published_orders"], final["published_total"], strings.Join(ids, ", ")))
	audit, _ := final["audit"].(map[string]any)
	concentration, _ := audit["concentration"].(float64)
	lines = append(lines, fmt.Sprintf("audit branch: top sku %v at %.0f%% of revenue — computed in parallel from the same forked state",
		audit["top_sku"], concentration*100))
	lines = append(lines, fmt.Sprintf("wall-clock: %.1fs", wallSeconds))
	return strings.Join(lines, "\n")
}
