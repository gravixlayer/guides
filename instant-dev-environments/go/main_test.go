package main

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

func TestParseArgsDefaultsAndValidation(t *testing.T) {
	if n, _ := parseArgs([]string{}); n != 3 {
		t.Fatalf("default wrong: %d", n)
	}
	if n, _ := parseArgs([]string{"--iterations", "5"}); n != 5 {
		t.Fatalf("parsed wrong: %d", n)
	}
	if _, err := parseArgs([]string{"--iterations", "0"}); err == nil {
		t.Fatal("expected error for 0")
	}
	if _, err := parseArgs([]string{"--iterations", "21"}); err == nil {
		t.Fatal("expected error for 21")
	}
}

func TestMedian(t *testing.T) {
	if m := median([]float64{3, 1, 2}); m != 2 {
		t.Fatalf("median wrong: %v", m)
	}
}

func TestRenderTableShape(t *testing.T) {
	out := renderTable([]float64{6.9, 7.0, 6.8}, []float64{0.2, 0.5, 0.2})
	if !strings.Contains(out, "speedup at median:") || !strings.Contains(out, "median 6.9s") {
		t.Fatalf("table malformed:\n%s", out)
	}
}

type fakeSandbox struct {
	id     string
	serves bool // when true, readiness probes answer "ready"
	killed bool
}

func (f *fakeSandbox) RuntimeID() string { return f.id }
func (f *fakeSandbox) WriteFile(path, content string) error {
	if !strings.HasSuffix(path, "server.py") {
		return fmt.Errorf("unexpected write: %s", path)
	}
	return nil
}
func (f *fakeSandbox) RunCommand(command string, timeout int, args ...string) (string, error) {
	joined := strings.Join(args, " ")
	if strings.Contains(joined, "curl") {
		if f.serves {
			return "ready", nil
		}
		return "waiting", nil
	}
	return "ok", nil
}
func (f *fakeSandbox) Kill() error { f.killed = true; return nil }

type fakeSnapshots struct{ created []string }

func (f *fakeSnapshots) CreateSnapshot(rid, name, kind string) error {
	f.created = append(f.created, name+":"+kind)
	return nil
}
func (f *fakeSnapshots) DeleteSnapshot(name string) error { return nil }

func TestRunBakesHotSnapshotThenMeasures(t *testing.T) {
	snaps := &fakeSnapshots{}
	newSb := func() (sandbox, error) { return &fakeSandbox{id: "baker", serves: true}, nil }
	newSbFromSnap := func(string) (sandbox, error) { return &fakeSandbox{id: "warm", serves: true}, nil }
	cold, warm, err := run(context.Background(), newSb, newSbFromSnap, snaps, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(cold) != 2 || len(warm) != 2 {
		t.Fatalf("expected 2+2 measurements, got %d+%d", len(cold), len(warm))
	}
	if len(snaps.created) != 1 || !strings.HasSuffix(snaps.created[0], ":hot") {
		t.Fatalf("expected one hot snapshot bake, got %v", snaps.created)
	}
}

func TestMeasureWarmSkipsPrepare(t *testing.T) {
	writes := 0
	sb := &fakeSandbox{id: "warm", serves: true}
	orig := sb.WriteFile
	_ = orig
	sb2 := &countingSandbox{fakeSandbox: sb, writes: &writes}
	warmFactory := func(string) (sandbox, error) { return sb2, nil }
	if _, err := measureWarm(warmFactory, "snap"); err != nil {
		t.Fatal(err)
	}
	if writes != 0 {
		t.Fatal("warm path must not write the server — the snapshot carries it")
	}
}

type countingSandbox struct {
	*fakeSandbox
	writes *int
}

func (c *countingSandbox) WriteFile(path, content string) error {
	*c.writes++
	return c.fakeSandbox.WriteFile(path, content)
}
