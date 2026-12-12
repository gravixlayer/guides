package main

import (
	"fmt"
	"strings"
	"testing"
)

func truthRows() []map[string]any {
	rows := []map[string]any{}
	for _, l := range data {
		row := map[string]any{"account": l.Account, "memo": l.Memo}
		if l.Debit != "" {
			row["debit"] = l.Debit
		}
		if l.Credit != "" {
			row["credit"] = l.Credit
		}
		rows = append(rows, row)
	}
	return rows
}

func TestVerdictExactWithTruth(t *testing.T) {
	if exact, detail := verify(truthRows()); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestJournalBalancesInTruth(t *testing.T) {
	// the fixture truth itself must balance — double-entry discipline
	d, c := 0.0, 0.0
	for _, l := range data {
		if l.Debit != "" {
			var v float64
			if _, err := fmt.Sscanf(l.Debit, "%f", &v); err == nil {
				d += v
			}
		}
		if l.Credit != "" {
			var v float64
			if _, err := fmt.Sscanf(l.Credit, "%f", &v); err == nil {
				c += v
			}
		}
	}
	// 4200 + 11850 + 775 = 16825 both sides
	if d != 16825.0 || c != 16825.0 {
		t.Fatalf("truth must balance at 16825: %.2f vs %.2f", d, c)
	}
}

func TestVerdictRejectsUnbalanced(t *testing.T) {
	rows := truthRows()
	rows[0]["debit"] = "4201.00"
	if exact, _ := verify(rows); exact {
		t.Fatal("unbalanced journal must fail")
	}
}

func TestVerdictRejectsMissingLine(t *testing.T) {
	if exact, _ := verify(truthRows()[:5]); exact {
		t.Fatal("missing line must fail")
	}
}

func TestEntrySkipsEmptyFields(t *testing.T) {
	anchors := map[string][2]float64{}
	for _, f := range fields {
		anchors[f] = [2]float64{10, 10}
	}
	anchors["post"] = [2]float64{20, 20}
	// line 0 has debit but no credit — credit field must not be clicked at all
	actions := entryActions(anchors, data[0])
	clicks := 0
	for _, a := range actions {
		if a["kind"] == "click" {
			clicks++
		}
	}
	// 3 filled fields (account, memo, debit) + post = 4 clicks, not 5
	if clicks != 4 {
		t.Fatalf("empty credit must be skipped entirely: %d clicks", clicks)
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "journal") || !strings.Contains(appSource, "debit") {
		t.Fatal("fixture must embed")
	}
}
