package main

import (
	"strings"
	"testing"
)

func truthRepair() repairResult {
	return repairResult{
		Iterations:  2,
		BaselineRed: true,
		Diagnosis:   "boundary-inversion",
		FixApplied:  true,
		FinalGreen:  true,
		TestCount:   5,
	}
}

func TestCorrectWithTruth(t *testing.T) {
	if !isCorrect(truthRepair()) {
		t.Fatal("truth must verify correct")
	}
}

func TestFailsWithoutRedBaseline(t *testing.T) {
	// a suite already green proves nothing about repair
	r := truthRepair()
	r.BaselineRed = false
	if isCorrect(r) {
		t.Fatal("green baseline must fail")
	}
}

func TestFailsWhenStillRed(t *testing.T) {
	r := truthRepair()
	r.FinalGreen = false
	if isCorrect(r) {
		t.Fatal("still-red must fail")
	}
}

func TestFailsOnWrongDiagnosis(t *testing.T) {
	r := truthRepair()
	r.Diagnosis = "wrong-diagnosis"
	if isCorrect(r) {
		t.Fatal("wrong diagnosis must fail")
	}
}

func TestFailsWhenNoFixApplied(t *testing.T) {
	r := truthRepair()
	r.FixApplied = false
	if isCorrect(r) {
		t.Fatal("no fix must fail")
	}
}

func TestFailsBeyondIterationBudget(t *testing.T) {
	r := truthRepair()
	r.Iterations = expectedMaxIterations + 1
	if isCorrect(r) {
		t.Fatal("beyond budget must fail")
	}
}

func TestFixtureCalcShipsBroken(t *testing.T) {
	// the calc fixture must exist with real logic — the repair target
	if !strings.Contains(calcSource, "def ") {
		t.Fatal("calc fixture must embed real logic")
	}
}

func TestRepairerEmbedsLoop(t *testing.T) {
	if !strings.Contains(repairerSource, "baseline_red") {
		t.Fatal("repairer must record the red baseline itself")
	}
}
