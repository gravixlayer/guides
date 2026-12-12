package main

import (
	"strings"
	"testing"
)

func TestSlicesPartitionExactly(t *testing.T) {
	s := slices()
	if len(s) != 3 {
		t.Fatalf("three forks, three slices: %d", len(s))
	}
	seen := map[string]int{}
	for _, slice := range s {
		if len(slice) != 3 {
			t.Fatalf("each slice exactly 3 orders: %d", len(slice))
		}
		for _, o := range slice {
			seen[o.OrderID]++
		}
	}
	// no overlap, no gaps — the partition property the whole guide rests on
	if len(seen) != 9 {
		t.Fatalf("partition must cover all 9 orders exactly once: %d", len(seen))
	}
	for id, count := range seen {
		if count != 1 {
			t.Fatalf("%s appears %d times — duplicates corrupt the union", id, count)
		}
	}
}

func TestVerifyUnionExactWithTruth(t *testing.T) {
	stores := [][]order{}
	for _, slice := range slices() {
		entries := append([]order{}, slice...)
		stores = append(stores, entries)
	}
	if exact, detail := verifyUnion(stores); !exact {
		t.Fatalf("truth must verify: %s", detail)
	}
}

func TestVerifyUnionRejectsDuplicate(t *testing.T) {
	// the concurrency failure mode: one order entered in two forks
	stores := [][]order{}
	for _, slice := range slices() {
		stores = append(stores, append([]order{}, slice...))
	}
	stores[0] = append(stores[0], orders[5]) // ORD-1006 twice across forks
	if exact, _ := verifyUnion(stores); exact {
		t.Fatal("duplicated order must fail")
	}
}

func TestVerifyUnionRejectsGap(t *testing.T) {
	stores := [][]order{}
	for _, slice := range slices() {
		stores = append(stores, append([]order{}, slice...))
	}
	stores[1] = stores[1][:2] // one order lost in fork 1
	if exact, detail := verifyUnion(stores); exact {
		t.Fatal("gapped union must fail")
	} else if !strings.Contains(detail, "MISMATCH") {
		t.Fatalf("detail: %s", detail)
	}
}

func TestVerifyUnionRejectsFieldCorruption(t *testing.T) {
	stores := [][]order{}
	for _, slice := range slices() {
		stores = append(stores, append([]order{}, slice...))
	}
	stores[2][0].Quantity = "99"
	if exact, detail := verifyUnion(stores); exact {
		t.Fatal("field corruption must fail")
	} else if !strings.Contains(detail, "ORD-1007") {
		t.Fatalf("verdict must name the corrupted order: %s", detail)
	}
}

func TestCountLines(t *testing.T) {
	if countLines("") != 0 {
		t.Fatal("empty input is zero entries")
	}
	if countLines("a\nb\n") != 2 {
		t.Fatal("two entries")
	}
}

func TestParseEntries(t *testing.T) {
	entries, err := parseEntries(`{"order_id":"ORD-1001","customer":"Acme Industrial","sku":"SKU-2201","quantity":"14"}`)
	if err != nil || len(entries) != 1 || entries[0].OrderID != "ORD-1001" {
		t.Fatalf("entries: %v %+v", err, entries)
	}
}

func TestAppSourceEmbeds(t *testing.T) {
	if !strings.Contains(appSource, "order") {
		t.Fatal("order app must embed")
	}
}
