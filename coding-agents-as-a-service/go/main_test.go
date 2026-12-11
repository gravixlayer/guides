package main

import (
	"strings"
	"testing"
)

func truthResults() map[string]taskResult {
	out := map[string]taskResult{}
	for _, t := range tasks {
		out[t.id] = taskResult{Task: t.id, Artifact: t.artifact, Lines: t.lines, SelfTest: true}
	}
	return out
}

func TestVerdictExactWithTruth(t *testing.T) {
	if !verdict(truthResults()) {
		t.Fatal("truth must verify")
	}
}

func TestVerdictRejectsFailedSelfTest(t *testing.T) {
	r := truthResults()
	fb := r["fizzbuzz"]
	fb.SelfTest = false
	r["fizzbuzz"] = fb
	if verdict(r) {
		t.Fatal("failed self-test must fail")
	}
}

func TestVerdictRejectsWrongLineCount(t *testing.T) {
	r := truthResults()
	st := r["stats"]
	st.Lines++
	r["stats"] = st
	if verdict(r) {
		t.Fatal("wrong line count must fail")
	}
}

func TestVerdictRejectsMissingTask(t *testing.T) {
	if verdict(map[string]taskResult{}) {
		t.Fatal("empty results must fail")
	}
}

func TestTasksHaveDistinctArtifacts(t *testing.T) {
	seen := map[string]bool{}
	for _, task := range tasks {
		if seen[task.artifact] {
			t.Fatalf("duplicate artifact: %s", task.artifact)
		}
		seen[task.artifact] = true
	}
}

func TestWorkerSourceEmbeds(t *testing.T) {
	if !strings.Contains(workerSource, "self_test") {
		t.Fatal("worker must embed the self-test contract")
	}
}
