package main

import (
	"strings"
	"testing"
)

func TestClassifyTable(t *testing.T) {
	// the correlation logic: generator meta + script sources, multi-tag allowed
	cases := []struct {
		generator string
		srcs      []string
		want      []string
	}{
		{"Nextcloud Pages", nil, []string{"react"}},
		{"", []string{"/static/react-dom.js"}, []string{"react"}},
		{"DrupalPress", nil, []string{"php-legacy"}},
		{"MoodlePress", nil, []string{"php-legacy"}},
		{"", []string{"/js/jquery.min.js"}, []string{"jquery"}},
		{"", nil, []string{"static"}},
		{"Nextcloud Pages", []string{"/js/jquery.min.js"}, []string{"react", "jquery"}},
	}
	for _, c := range cases {
		got := classify(c.generator, c.srcs)
		if len(got) != len(c.want) {
			t.Fatalf("classify(%q, %v): got %v want %v", c.generator, c.srcs, got, c.want)
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Fatalf("classify(%q, %v): got %v want %v", c.generator, c.srcs, got, c.want)
			}
		}
	}
}

func truthSites() []siteResult {
	// the real fixture distribution — echo-manufacturing is the one double-tagged
	// site (php-legacy + jquery), so 13 tag assignments across 12 sites
	return []siteResult{
		{Host: "alpha-logistics.example", Stack: []string{"react"}},
		{Host: "bravo-retail.example", Stack: []string{"jquery"}},
		{Host: "charlie-fintech.example", Stack: []string{"react"}},
		{Host: "delta-health.example", Stack: []string{"php-legacy"}},
		{Host: "echo-manufacturing.example", Stack: []string{"php-legacy", "jquery"}},
		{Host: "foxtrot-saas.example", Stack: []string{"react"}},
		{Host: "golf-education.example", Stack: []string{"php-legacy"}},
		{Host: "hotel-energy.example", Stack: []string{"static"}},
		{Host: "india-media.example", Stack: []string{"jquery"}},
		{Host: "juliet-insurance.example", Stack: []string{"php-legacy"}},
		{Host: "kilo-automotive.example", Stack: []string{"react"}},
		{Host: "lima-realestate.example", Stack: []string{"jquery"}},
	}
}

func TestVerdictExactWithTruth(t *testing.T) {
	ok, counts, dominant := verdict(truthSites())
	if !ok {
		t.Fatalf("truth must verify, counts %v", counts)
	}
	if dominant != "react" && dominant != "php-legacy" && dominant != "jquery" {
		t.Fatalf("dominant must be a real segment, got %s", dominant)
	}
}

func TestVerdictRejectsWrongCount(t *testing.T) {
	sites := truthSites()
	// break the react segment
	for i := range sites {
		if sites[i].Stack[0] == "react" {
			sites[i].Stack = []string{"static"}
			break
		}
	}
	ok, _, _ := verdict(sites)
	if ok {
		t.Fatal("wrong segment count must fail")
	}
}

func TestVerdictRejectsPartialCrawl(t *testing.T) {
	ok, _, _ := verdict(truthSites()[:8])
	if ok {
		t.Fatal("partial crawl must fail")
	}
}

func TestWebSourceEmbeds(t *testing.T) {
	if !strings.Contains(webSource, "cta") {
		t.Fatal("web fixture must embed the sites")
	}
}
