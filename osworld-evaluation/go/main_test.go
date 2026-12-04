package main

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestParseOptionsDefaults(t *testing.T) {
	o, err := parseOptions([]string{})
	if err != nil {
		t.Fatal(err)
	}
	if o.tasks != 3 || o.model != "gpt-4o" || o.envs != 1 || o.maxSteps != 15 {
		t.Fatalf("wrong defaults: %+v", o)
	}
	if o.verify || o.clean {
		t.Fatal("flags must default false")
	}
}

func TestParseOptionsValidation(t *testing.T) {
	for _, argv := range [][]string{
		{"--tasks", "0"}, {"--tasks", "abc"}, {"--observation", "bogus"},
	} {
		if _, err := parseOptions(argv); err == nil {
			t.Fatalf("expected error for %v", argv)
		}
	}
	o, err := parseOptions([]string{"--ci"})
	if err != nil || o.tasks != 1 {
		t.Fatal("--ci must select exactly one task")
	}
}

func TestModelKeyEnvFamilies(t *testing.T) {
	cases := map[string]string{
		"gpt-4o": "OPENAI_API_KEY", "o3": "OPENAI_API_KEY",
		"claude-sonnet-4-5": "ANTHROPIC_API_KEY", "gemini-2.0": "GOOGLE_API_KEY",
		"qwen-vl": "DASHSCOPE_API_KEY", "llama-local": "",
	}
	for model, want := range cases {
		if got := modelKeyEnv(model); got != want {
			t.Errorf("modelKeyEnv(%q) = %q, want %q", model, got, want)
		}
	}
}

func TestParsePythonVersion(t *testing.T) {
	maj, min, ok := parsePythonVersion("Python 3.12.7")
	if !ok || maj != 3 || min != 12 {
		t.Fatal("3.12.7 must parse")
	}
	if _, _, ok := parsePythonVersion("garbage"); ok {
		t.Fatal("garbage must not parse")
	}
	if !supportedPython(3, 10) || !supportedPython(3, 12) {
		t.Fatal("3.10–3.12 supported")
	}
	if supportedPython(3, 9) || supportedPython(3, 13) {
		t.Fatal("3.9 and 3.13 unsupported")
	}
}

func TestSelectTasksDeterministicAndBounded(t *testing.T) {
	all := map[string][]string{"chrome": {"b", "a", "c"}, "gimp": {"z", "y"}}
	sel := selectTasks(all, 3, "")
	if !reflect.DeepEqual(sel, map[string][]string{"chrome": {"a", "b", "c"}}) {
		t.Fatalf("bounded selection wrong: %v", sel)
	}
	sel = selectTasks(all, 2, "gimp")
	if !reflect.DeepEqual(sel, map[string][]string{"gimp": {"y", "z"}}) {
		t.Fatalf("domain selection wrong: %v", sel)
	}
}

func TestShardRoundrobinLossless(t *testing.T) {
	selection := map[string][]string{"chrome": {"a", "b", "c"}, "gimp": {"x", "y"}}
	shards := shard(selection, 2)
	if len(shards) != 2 {
		t.Fatalf("expected 2 lanes, got %d", len(shards))
	}
	flat := []string{}
	for _, s := range shards {
		for _, ids := range s {
			flat = append(flat, ids...)
		}
	}
	if len(flat) != 5 {
		t.Fatalf("lossy shard: %d of 5 tasks", len(flat))
	}
	if len(shard(map[string][]string{"chrome": {"a"}}, 4)) != 1 {
		t.Fatal("single task must never shard beyond one lane")
	}
}

func TestMarkCleanStateProviderPatchesOnce(t *testing.T) {
	src := "x\nif self.provider_name in {\"docker\"}:\n    pass\n"
	patched, err := markCleanStateProvider(src)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(patched, `"gravix", "docker"`) {
		t.Fatalf("gravix not added: %s", patched)
	}
	again, err := markCleanStateProvider(patched)
	if err != nil || again != patched {
		t.Fatal("must be idempotent")
	}
	if _, err := markCleanStateProvider("nothing relevant here"); err == nil {
		t.Fatal("moved layout must throw")
	}
}

func TestLaneBudgetScalesWithTasksAndSteps(t *testing.T) {
	if laneBudgetMs(1, 15) != 15*45_000+300_000 {
		t.Fatal("single-task budget wrong")
	}
	if laneBudgetMs(3, 15) != 3*laneBudgetMs(1, 15) {
		t.Fatal("budget must scale linearly with tasks")
	}
}

func TestHashTreeDeterministicAndContentSensitive(t *testing.T) {
	dir := t.TempDir()
	os.Mkdir(filepath.Join(dir, "b"), 0o755)
	os.WriteFile(filepath.Join(dir, "a.txt"), []byte("alpha"), 0o644)
	os.WriteFile(filepath.Join(dir, "b", "c.txt"), []byte("beta"), 0o644)
	digest := func() string {
		h := sha256.New()
		if err := hashTree(dir, h, ""); err != nil {
			t.Fatal(err)
		}
		return string(h.Sum(nil))
	}
	first := digest()
	if digest() != first {
		t.Fatal("must be deterministic")
	}
	os.WriteFile(filepath.Join(dir, "a.txt"), []byte("changed"), 0o644)
	if digest() == first {
		t.Fatal("must be content-sensitive")
	}
}
