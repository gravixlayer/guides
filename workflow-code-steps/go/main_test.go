package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
)

func TestPipelineShape(t *testing.T) {
	want := []string{"ingest", "enrich", "validate", "publish"}
	if len(pipeline) != 4 {
		t.Fatal("pipeline must have 4 steps")
	}
	for i, step := range want {
		if pipeline[i] != step {
			t.Fatalf("pipeline order wrong at %d: %s", i, pipeline[i])
		}
		if len(steps[step]) < 50 {
			t.Fatalf("%s must carry real code", step)
		}
		if !strings.Contains(steps[step], "/workspace/state/out.json") {
			t.Fatalf("%s must write output state", step)
		}
	}
	for _, step := range pipeline[1:] {
		if !strings.Contains(steps[step], "/workspace/state/in.json") {
			t.Fatalf("%s must read input state", step)
		}
	}
}

// faithful fake: mirrors the exact data contract of the fixture steps
type fakeMachine struct {
	files map[string]string
	log   *[]string
}

func (f *fakeMachine) id() string                  { return "fake" }
func (f *fakeMachine) writeFile(p, c string) error { f.files[p] = c; return nil }
func (f *fakeMachine) kill() error                 { *f.log = append(*f.log, "kill"); return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := command + " " + strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "step.py"):
		code := f.files["/workspace/state/step.py"]
		raw := f.files["/workspace/state/in.json"]
		var out map[string]any
		switch code {
		case steps["ingest"]:
			out = map[string]any{"orders": []map[string]any{
				{"id": "ORD-1", "sku": "widget", "qty": 5.0, "unit_price": 12.0},
				{"id": "ORD-2", "sku": "gadget", "qty": 2.0, "unit_price": 34.0},
				{"id": "ORD-3", "sku": "doohickey", "qty": 0.0, "unit_price": 56.0},
				{"id": "ORD-4", "sku": "widget", "qty": 11.0, "unit_price": 12.0},
			}}
		case steps["enrich"]:
			var data map[string]any
			json.Unmarshal([]byte(raw), &data)
			for _, o := range data["orders"].([]any) {
				order := o.(map[string]any)
				order["total"] = order["qty"].(float64) * order["unit_price"].(float64)
				if order["qty"].(float64) >= 10 {
					order["size"] = "bulk"
				} else {
					order["size"] = "standard"
				}
			}
			out = data
		case steps["validate"]:
			var data map[string]any
			json.Unmarshal([]byte(raw), &data)
			valid := []any{}
			rejected := []any{}
			for _, o := range data["orders"].([]any) {
				order := o.(map[string]any)
				if order["qty"].(float64) > 0 {
					valid = append(valid, order)
				} else {
					rejected = append(rejected, order["id"])
				}
			}
			out = map[string]any{"orders": valid, "rejected": rejected}
		case steps["audit"]:
			var data map[string]any
			json.Unmarshal([]byte(raw), &data)
			bySku := map[string]float64{}
			for _, o := range data["orders"].([]any) {
				order := o.(map[string]any)
				bySku[order["sku"].(string)] += order["total"].(float64)
			}
			top := ""
			best := -1.0
			for sku, v := range bySku {
				if v > best {
					best = v
					top = sku
				}
			}
			sum := 0.0
			for _, v := range bySku {
				sum += v
			}
			out = map[string]any{"revenue_by_sku": bySku, "top_sku": top, "concentration": best / sum}
		default:
			var data map[string]any
			json.Unmarshal([]byte(raw), &data)
			total := 0.0
			for _, o := range data["orders"].([]any) {
				total += o.(map[string]any)["total"].(float64)
			}
			out = map[string]any{"published_orders": float64(len(data["orders"].([]any))), "published_total": total, "rejected": data["rejected"]}
		}
		body, _ := json.Marshal(out)
		f.files["/workspace/state/out.json"] = string(body)
		*f.log = append(*f.log, "step")
		return cmdResult{success: true, stdout: "step log\n"}, nil
	case strings.HasPrefix(joined, "cp "):
		parts := strings.Fields(joined)
		if content, ok := f.files[parts[1]]; ok {
			f.files[parts[2]] = content
		}
		return cmdResult{success: true}, nil
	case strings.HasPrefix(joined, "sha256sum"):
		parts := strings.Fields(joined)
		sum := sha256.Sum256([]byte(f.files[parts[1]]))
		return cmdResult{success: true, stdout: hex.EncodeToString(sum[:]) + "  " + parts[1]}, nil
	case strings.HasPrefix(joined, "cat"):
		return cmdResult{success: true, stdout: f.files["/workspace/state/out.json"]}, nil
	}
	return cmdResult{success: true}, nil
}

func fakeFactory(log *[]string) func() (machine, error) {
	return func() (machine, error) {
		return &fakeMachine{files: map[string]string{}, log: log}, nil
	}
}

// faithful fork: the child's filesystem is a byte-identical copy of the
// parent's at fork time — exactly what the platform primitive guarantees.
func fakeFork(log *[]string) forkMachineFn {
	return func(base machine, count int) ([]machine, error) {
		parent := base.(*fakeMachine)
		children := make([]machine, 0, count)
		for i := 0; i < count; i++ {
			copied := map[string]string{}
			for k, v := range parent.files {
				copied[k] = v
			}
			children = append(children, &fakeMachine{files: copied, log: log})
		}
		*log = append(*log, "fork")
		return children, nil
	}
}

func TestRunStepRejectsUnknown(t *testing.T) {
	log := []string{}
	if _, err := runStep("bogus", nil, fakeFactory(&log)); err == nil {
		t.Fatal("unknown step must error")
	}
}

func TestPipelineThreadsToCorrectFinalAnswer(t *testing.T) {
	log := []string{}
	results, err := runPipeline(fakeFactory(&log), fakeFork(&log))
	if err != nil {
		t.Fatal(err)
	}
	stepsRun := []string{}
	var final map[string]any
	for _, r := range results {
		stepsRun = append(stepsRun, r.step)
		if r.step == "__join__" {
			final = r.stateOut
		}
	}
	if stepsRun[0] != "ingest" || stepsRun[1] != "enrich" {
		t.Fatalf("head order wrong: %v", stepsRun)
	}
	if final == nil {
		t.Fatal("join step missing")
	}
	if final["published_orders"] != float64(3) {
		t.Fatalf("want 3 published, got %v", final["published_orders"])
	}
	if final["published_total"] != 260.0 {
		t.Fatalf("want total 260, got %v", final["published_total"])
	}
	rejected := final["rejected"].([]any)
	if len(rejected) != 1 || rejected[0] != "ORD-3" {
		t.Fatalf("rejected wrong: %v", rejected)
	}
	audit := final["audit"].(map[string]any)
	if audit["top_sku"] != "widget" {
		t.Fatalf("audit must compute from the same forked state: %v", audit)
	}
	forked := false
	for _, l := range log {
		if l == "fork" {
			forked = true
		}
	}
	if !forked {
		t.Fatal("branches must come from fork, not fresh machines")
	}
}

func TestInheritedStateHashIdenticalAcrossForkBranches(t *testing.T) {
	log := []string{}
	results, err := runPipeline(fakeFactory(&log), fakeFork(&log))
	if err != nil {
		t.Fatal(err)
	}
	hashes := map[string]bool{}
	for _, r := range results {
		if r.stateSha256 != "" {
			hashes[r.stateSha256] = true
		}
	}
	if len(hashes) != 1 {
		t.Fatalf("inheritance proof must be a single hash, got %v", hashes)
	}
}

func TestRenderReport(t *testing.T) {
	out := renderReport([]stepResult{
		{step: "ingest", log: "ingested 4 orders", stateOut: map[string]any{}},
		{step: "publish", log: "x", stateOut: map[string]any{}, branch: "validate/publish", stateSha256: "abcdef1234567890ff"},
		{step: "audit", log: "y", stateOut: map[string]any{}, branch: "audit", stateSha256: "abcdef1234567890ff"},
		{step: "__join__", stateOut: map[string]any{"published_orders": 3.0, "published_total": 260.0, "rejected": []any{"ORD-3"}, "audit": map[string]any{"top_sku": "widget", "concentration": 0.738}}},
	}, 31.2)
	if !strings.Contains(out, "published") || !strings.Contains(out, "ORD-3") {
		t.Fatal(out)
	}
	if !strings.Contains(out, "IDENTICAL across branches") {
		t.Fatalf("report must surface the inheritance proof: %s", out)
	}
	if !strings.Contains(out, "widget") {
		t.Fatalf("report must surface the audit branch: %s", out)
	}
}
