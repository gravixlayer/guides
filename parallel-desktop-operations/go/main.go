// Parallel desktop operations — Go port.
//
// Prepare once, fork mid-workflow, fan out — 9 orders across 3 forks,
// no gaps, no duplicates. Same guide as typescript/ and python/.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

//go:embed order_app.py
var appSource string

type order struct {
	OrderID  string `json:"order_id"`
	Customer string `json:"customer"`
	SKU      string `json:"sku"`
	Quantity string `json:"quantity"`
}

var orders = []order{
	{OrderID: "ORD-1001", Customer: "Acme Industrial", SKU: "SKU-2201", Quantity: "14"},
	{OrderID: "ORD-1002", Customer: "Acme Industrial", SKU: "SKU-2202", Quantity: "8"},
	{OrderID: "ORD-1003", Customer: "Baltic Retail", SKU: "SKU-2203", Quantity: "22"},
	{OrderID: "ORD-1004", Customer: "Baltic Retail", SKU: "SKU-2204", Quantity: "5"},
	{OrderID: "ORD-1005", Customer: "Cobalt Health", SKU: "SKU-2205", Quantity: "31"},
	{OrderID: "ORD-1006", Customer: "Cobalt Health", SKU: "SKU-2206", Quantity: "17"},
	{OrderID: "ORD-1007", Customer: "Delta Freight", SKU: "SKU-2207", Quantity: "9"},
	{OrderID: "ORD-1008", Customer: "Delta Freight", SKU: "SKU-2208", Quantity: "26"},
	{OrderID: "ORD-1009", Customer: "Delta Freight", SKU: "SKU-2209", Quantity: "11"},
}

// slices partitions the work — one contiguous slice per fork, no overlap.
func slices() [][]order {
	return [][]order{orders[0:3], orders[3:6], orders[6:9]}
}

type cmdResult struct {
	stdout  string
	success bool
}

type windowInfo struct {
	id    int
	title string
}

func (o order) field(name string) string {
	switch name {
	case "order_id":
		return o.OrderID
	case "customer":
		return o.Customer
	case "sku":
		return o.SKU
	case "quantity":
		return o.Quantity
	}
	return ""
}

func orderEntryActions(anchors map[string][2]float64, o order) []map[string]any {
	actions := []map[string]any{}
	for _, field := range []string{"order_id", "customer", "sku", "quantity"} {
		xy := anchors[field]
		actions = append(actions,
			map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
			map[string]any{"kind": "wait", "ms": 180},
			map[string]any{"kind": "type", "key": map[string]any{"text": o.field(field)}},
			map[string]any{"kind": "wait", "ms": 120},
		)
	}
	xy := anchors["save"]
	actions = append(actions,
		map[string]any{"kind": "click", "x": xy[0], "y": xy[1]},
		map[string]any{"kind": "wait", "ms": 250},
	)
	return actions
}

// verifyUnion — the fork-partition proof: the union across forks is exactly
// the order set — no gaps, no duplicates, every field exact.
func verifyUnion(stores [][]order) (bool, string) {
	all := []order{}
	for _, s := range stores {
		all = append(all, s...)
	}
	ids := []string{}
	for _, e := range all {
		ids = append(ids, e.OrderID)
	}
	sort.Strings(ids)
	expected := []string{}
	truth := map[string]order{}
	for _, o := range orders {
		expected = append(expected, o.OrderID)
		truth[o.OrderID] = o
	}
	sort.Strings(expected)
	idsExact := equalStrings(ids, expected)
	mismatch := ""
	for _, e := range all {
		t, ok := truth[e.OrderID]
		if !ok || t.Customer != e.Customer || t.SKU != e.SKU || t.Quantity != e.Quantity {
			mismatch = e.OrderID
			break
		}
	}
	exact := idsExact && mismatch == "" && len(all) == 9
	if exact {
		return true, fmt.Sprintf("EXACT — 9/9 orders across %d forks, no gaps, no duplicates", len(stores))
	}
	detail := fmt.Sprintf("MISMATCH — %d entries", len(all))
	if mismatch != "" {
		detail += fmt.Sprintf(", first bad: %s", mismatch)
	}
	if !idsExact {
		detail += ", id-set wrong"
	}
	return false, detail
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func parseAnchors(raw string) (map[string][2]float64, error) {
	var m map[string][2]float64
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &m); err != nil {
		return nil, fmt.Errorf("anchors: %w", err)
	}
	return m, nil
}

func parseEntries(raw string) ([]order, error) {
	out := []order{}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var o order
		if err := json.Unmarshal([]byte(line), &o); err != nil {
			return nil, fmt.Errorf("parse entry: %w", err)
		}
		out = append(out, o)
	}
	return out, nil
}

func countLines(raw string) int {
	if strings.TrimSpace(raw) == "" {
		return 0
	}
	n := 0
	for _, line := range strings.Split(raw, "\n") {
		if strings.TrimSpace(line) != "" {
			n++
		}
	}
	return n
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
