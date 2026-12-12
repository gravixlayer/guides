package main

import (
	"strings"
	"testing"
)

func TestVerdictExactWithTruth(t *testing.T) {
	truth := []string{}
	for _, c := range testCases {
		truth = append(truth, c.expect)
	}
	if exact, detail, passed := verifySuite(truth); !exact || passed != len(testCases) {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerdictRejectsWrongArithmetic(t *testing.T) {
	truth := []string{"13", "48", "5", "error", "4"} // 7+5=12, not 13
	if exact, _, _ := verifySuite(truth); exact {
		t.Fatal("wrong arithmetic must fail")
	}
}

func TestVerdictRejectsDivZeroAsNumber(t *testing.T) {
	// the classic calculator bug: divide by zero producing a number instead of error
	truth := []string{"12", "48", "5", "0", "4"}
	if exact, _, _ := verifySuite(truth); exact {
		t.Fatal("divide by zero as a number must fail")
	}
}

func TestVerdictRejectsMissingCases(t *testing.T) {
	if exact, _, _ := verifySuite([]string{"12"}); exact {
		t.Fatal("incomplete run must fail")
	}
}

func TestCasesExerciseRealBehavior(t *testing.T) {
	// the suite must cover error handling and state reset, not just happy paths
	names := ""
	for _, c := range testCases {
		names += c.name + " "
	}
	if !strings.Contains(names, "error") || !strings.Contains(names, "clear") {
		t.Fatal("suite must exercise error and reset behavior")
	}
}

func TestCaseActionsOneClickPerKey(t *testing.T) {
	anchors := map[string][2]float64{}
	for _, k := range []string{"7", "+", "5", "=", "C"} {
		anchors[k] = [2]float64{1, 1}
	}
	actions, err := caseActions(anchors, testCases[0])
	if err != nil {
		t.Fatal(err)
	}
	clicks := 0
	for _, a := range actions {
		if a["kind"] == "click" {
			clicks++
		}
	}
	if clicks != len(testCases[0].keys) {
		t.Fatalf("one click per key: %d vs %d", clicks, len(testCases[0].keys))
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "result") {
		t.Fatal("calc fixture must embed")
	}
}
