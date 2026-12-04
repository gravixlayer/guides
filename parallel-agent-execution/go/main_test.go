package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestParseArgsCapsFanout(t *testing.T) {
	if _, err := parseArgs([]string{"--fanout", "11"}); err == nil {
		t.Fatal("expected error for fanout 11")
	}
	a, err := parseArgs([]string{})
	if err != nil {
		t.Fatalf("defaults: %v", err)
	}
	want := []int{1, 2, 5, 10}
	if fmt.Sprint(a.fanout) != fmt.Sprint(want) {
		t.Fatalf("default fanout %v, want %v", a.fanout, want)
	}
}

func TestPartitionRoundrobinLossless(t *testing.T) {
	groups := partition(10, 3)
	flat := []int{}
	for _, g := range groups {
		flat = append(flat, g...)
	}
	if len(flat) != 10 {
		t.Fatalf("lossy partition: %d shards across groups", len(flat))
	}
	seen := map[int]bool{}
	for _, i := range flat {
		if seen[i] {
			t.Fatalf("shard %d assigned twice", i)
		}
		seen[i] = true
	}
	if len(groups) != 3 {
		t.Fatalf("expected 3 groups, got %d", len(groups))
	}
}

func TestPartitionMoreWorkersThanShards(t *testing.T) {
	groups := partition(2, 5)
	if len(groups) != 2 {
		t.Fatalf("empty groups must be dropped: got %d groups", len(groups))
	}
}

func TestShardManifestShape(t *testing.T) {
	files := shardManifest(4)
	if len(files) != 4 {
		t.Fatalf("expected 4 files, got %d", len(files))
	}
	if _, ok := files["shard-0.log"]; !ok {
		t.Fatal("shard-0.log missing from manifest")
	}
}

func TestRenderTableShape(t *testing.T) {
	rows := []row{
		{workers: 1, wallMs: 10000, shardsProcessed: 10, lines: 4000},
		{workers: 10, wallMs: 2500, shardsProcessed: 10, lines: 4000},
	}
	out := renderTable(rows)
	if !strings.Contains(out, "4.00x") {
		t.Fatalf("speedup missing from table:\n%s", out)
	}
	if !strings.HasPrefix(out, "workers") {
		t.Fatalf("header must lead the table:\n%s", out)
	}
}

type fakeMachine struct {
	rtID   string
	writes []string
	killed bool
}

func (f *fakeMachine) id() string { return f.rtID }

func (f *fakeMachine) writeFile(path, content string) error {
	f.writes = append(f.writes, path)
	return nil
}

func (f *fakeMachine) runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error) {
	// faithful fake: args are [process.py, shard paths..., rounds] — the real
	// processor reports exactly what it was asked to process, so must this one
	n := len(args) - 2
	return cmdResult{stdout: fmt.Sprintf(`{"processed": %d, "lines": %d, "checksums": []}`, n, n*400), exitCode: 0}, nil
}

func (f *fakeMachine) kill() error {
	f.killed = true
	return nil
}

func TestRunForkScalingUsesForkAndCleansAll(t *testing.T) {
	made := []*fakeMachine{}
	forked := []*fakeMachine{}
	c := client{
		create: func() (machine, error) {
			m := &fakeMachine{rtID: fmt.Sprintf("rt-%d", len(made))}
			made = append(made, m)
			return m, nil
		},
		fork: func(runtimeID string, count int) ([]machine, error) {
			ms := []machine{}
			for i := 0; i < count; i++ {
				m := &fakeMachine{rtID: fmt.Sprintf("child-%d", i)}
				forked = append(forked, m)
				ms = append(ms, m)
			}
			return ms, nil
		},
	}
	rows, err := run(c, args{fanout: []int{1, 3}, shards: 6, rounds: 10})
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(rows))
	}
	if rows[1].workers != 3 {
		t.Fatalf("fan-out 3 row reports %d workers", rows[1].workers)
	}
	// every machine ever created must be destroyed — parent and children alike
	for _, m := range append(append([]*fakeMachine{}, made...), forked...) {
		if !m.killed {
			t.Fatalf("machine %s leaked", m.rtID)
		}
	}
	// lossless: all 6 shards processed in every configuration
	for _, r := range rows {
		if r.shardsProcessed != 6 {
			t.Fatalf("fan-out %d processed %d of 6 shards", r.workers, r.shardsProcessed)
		}
	}
}

func TestRunConfigurationFailsWhenForkShort(t *testing.T) {
	c := client{
		create: func() (machine, error) {
			return &fakeMachine{rtID: "parent"}, nil
		},
		fork: func(runtimeID string, count int) ([]machine, error) {
			// fewer children than requested — the run must fail, not silently under-scale
			return []machine{&fakeMachine{rtID: "only-child"}}, nil
		},
	}
	_, err := runConfiguration(c, shardManifest(6), 4, 10)
	if err == nil || !strings.Contains(err.Error(), "forks failed") {
		t.Fatalf("expected fork-shortfall error, got %v", err)
	}
}
