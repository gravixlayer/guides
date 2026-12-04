// Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.
//
// GRAVIXLAYER_API_KEY is the only infrastructure secret. The model under test
// is a parameter of the benchmark: evaluating a model needs that model's own
// key (OPENAI_API_KEY for gpt-*, ANTHROPIC_API_KEY for claude-*, ...), which
// the benchmark's agent reads. `--verify` needs no model key at all.
//
//	go run . --verify             infrastructure check, no model key
//	go run .                      3 tasks, gpt-4o
//	go run . --tasks 20 --envs 4 --model claude-sonnet-4-5
//	go run . --domain chrome --observation screenshot
//	go run . --clean
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	here      = executableDir()
	upstream  = filepath.Join(here, "_upstream")
	venv      = filepath.Join(upstream, ".venv")
	py        = filepath.Join(venv, "bin", "python")
	results   = filepath.Join(here, "..", "results", "go")
	runs      = filepath.Join(results, "osworld-runs")
	osworldRepo = "https://github.com/xlang-ai/OSWorld.git"
	// Explicit template name escape hatch — a centrally prebuilt template, for
	// example. When unset, the name is content-addressed (see templateName).
	templateOverride     = os.Getenv("GRAVIX_OSWORLD_TEMPLATE")
	registrationSentinel = "# gravix-provider-registration"
)

func executableDir() string {
	// the harness orchestrates files relative to its own source tree — go run
	// builds elsewhere, so resolve from the working directory the operator
	// launches in, which the contract fixes as the language directory
	wd, err := os.Getwd()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: working directory: %v\n", err)
		os.Exit(1)
	}
	return wd
}

type options struct {
	verify     bool
	clean      bool
	tasks      int
	domain     string
	model      string
	observation string
	envs       int
	maxSteps   int
}

func parseOptions(argv []string) (options, error) {
	get := func(k string) string {
		for i, a := range argv {
			if a == k && i+1 < len(argv) {
				return argv[i+1]
			}
		}
		return ""
	}
	has := func(k string) bool {
		for _, a := range argv {
			if a == k {
				return true
			}
		}
		return false
	}
	intOpt := func(k string, d int) (int, error) {
		v := get(k)
		if v == "" {
			return d, nil
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return 0, fmt.Errorf("%s must be a positive integer, got %q", k, v)
		}
		return n, nil
	}
	observation := get("--observation")
	if observation == "" {
		observation = "screenshot"
	}
	switch observation {
	case "screenshot", "a11y_tree", "screenshot_a11y_tree", "som":
	default:
		return options{}, fmt.Errorf("--observation must be screenshot | a11y_tree | screenshot_a11y_tree | som")
	}
	tasks, err := intOpt("--tasks", 3)
	if err != nil {
		return options{}, err
	}
	if has("--ci") {
		tasks = 1
	}
	envs, err := intOpt("--envs", 1)
	if err != nil {
		return options{}, err
	}
	maxSteps, err := intOpt("--max-steps", 15)
	if err != nil {
		return options{}, err
	}
	model := get("--model")
	if model == "" {
		model = "gpt-4o"
	}
	return options{
		verify: has("--verify"), clean: has("--clean"), tasks: tasks,
		domain: get("--domain"), model: model, observation: observation,
		envs: envs, maxSteps: maxSteps,
	}, nil
}

// modelKeyEnv is the environment variable the benchmark's agent reads for a model family.
func modelKeyEnv(model string) string {
	patterns := []struct {
		re  *regexp.Regexp
		env string
	}{
		{regexp.MustCompile(`(?i)^(gpt|o\d|chatgpt|computer-use)`), "OPENAI_API_KEY"},
		{regexp.MustCompile(`(?i)^claude`), "ANTHROPIC_API_KEY"},
		{regexp.MustCompile(`(?i)^gemini`), "GOOGLE_API_KEY"},
		{regexp.MustCompile(`(?i)^qwen`), "DASHSCOPE_API_KEY"},
	}
	for _, p := range patterns {
		if p.re.MatchString(model) {
			return p.env
		}
	}
	return ""
}

func parsePythonVersion(out string) (int, int, bool) {
	m := regexp.MustCompile(`Python (\d+)\.(\d+)`).FindStringSubmatch(out)
	if m == nil {
		return 0, 0, false
	}
	maj, _ := strconv.Atoi(m[1])
	min, _ := strconv.Atoi(m[2])
	return maj, min, true
}

func supportedPython(maj, min int) bool { return maj == 3 && min >= 10 && min <= 12 }

// selectTasks is a deterministic, sorted task selection in the benchmark's meta-file shape.
func selectTasks(all map[string][]string, limit int, domain string) map[string][]string {
	sel := map[string][]string{}
	remaining := limit
	domains := make([]string, 0, len(all))
	for d := range all {
		domains = append(domains, d)
	}
	sort.Strings(domains)
	for _, dom := range domains {
		if domain != "" && dom != domain {
			continue
		}
		ids := append([]string{}, all[dom]...)
		sort.Strings(ids)
		take := ids
		if len(take) > remaining {
			take = take[:remaining]
		}
		if len(take) > 0 {
			sel[dom] = take
		}
		remaining -= len(take)
		if remaining <= 0 {
			break
		}
	}
	return sel
}

// shard round-robins a selection into at most `lanes` independent meta files.
func shard(selection map[string][]string, lanes int) []map[string][]string {
	type pair struct{ dom, id string }
	flat := []pair{}
	domains := make([]string, 0, len(selection))
	for d := range selection {
		domains = append(domains, d)
	}
	sort.Strings(domains)
	for _, dom := range domains {
		for _, id := range selection[dom] {
			flat = append(flat, pair{dom, id})
		}
	}
	n := lanes
	if len(flat) < n {
		n = len(flat)
	}
	if n < 1 {
		n = 1
	}
	shards := make([]map[string][]string, n)
	for i := range shards {
		shards[i] = map[string][]string{}
	}
	for i, p := range flat {
		shards[i%n][p.dom] = append(shards[i%n][p.dom], p.id)
	}
	return shards
}

// run executes a step with its output streamed — long steps show progress.
func run(cmd string, args ...string) error {
	fmt.Printf("+ %s %s\n", cmd, strings.Join(args, " "))
	c := exec.Command(cmd, args...)
	c.Stdout = os.Stdout
	c.Stderr = os.Stderr
	return c.Run()
}

func runIn(dir, cmd string, args ...string) error {
	fmt.Printf("+ %s %s\n", cmd, strings.Join(args, " "))
	c := exec.Command(cmd, args...)
	c.Dir = dir
	c.Stdout = os.Stdout
	c.Stderr = os.Stderr
	return c.Run()
}

func capture(cmd string, args ...string) (string, error) {
	out, err := exec.Command(cmd, args...).Output()
	return strings.TrimSpace(string(out)), err
}

func captureIn(dir, cmd string, args ...string) (string, error) {
	c := exec.Command(cmd, args...)
	c.Dir = dir
	out, err := c.Output()
	return strings.TrimSpace(string(out)), err
}

func cloneUpstream() error {
	if st, err := os.Stat(filepath.Join(upstream, "desktop_env")); err == nil && st.IsDir() {
		fmt.Println("upstream OSWorld: present, reusing")
		return nil
	}
	return run("git", "clone", "--quiet", "--depth", "1", osworldRepo, upstream)
}

var cleanStateRe = regexp.MustCompile(`provider_name in \{[^}]*"gravix"`)
var dockerSetRe = regexp.MustCompile(`(self\.provider_name in \{)("docker")`)

// markCleanStateProvider adds gravix to the clean-state provider allowlist —
// a Gravix revert restores a fresh runtime. Throws if the layout moved.
func markCleanStateProvider(src string) (string, error) {
	if cleanStateRe.MatchString(src) {
		return src, nil
	}
	patched := dockerSetRe.ReplaceAllString(src, `${1}"gravix", $2`)
	if patched == src {
		return "", fmt.Errorf("upstream DesktopEnv no longer has the clean-state provider set this harness extends — pin an older OSWorld commit")
	}
	return patched, nil
}

// hashTree hashes a directory tree deterministically: sorted entries, relative
// path then content, so the digest depends on exactly what the build copies in.
func hashTree(dir string, h interface{ Write([]byte) (int, error) }, rel string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		r := entry.Name()
		if rel != "" {
			r = rel + "/" + entry.Name()
		}
		p := filepath.Join(dir, entry.Name())
		if entry.IsDir() {
			if err := hashTree(p, h, r); err != nil {
				return err
			}
		} else if entry.Type().IsRegular() {
			h.Write([]byte(r))
			content, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			h.Write(content)
		}
	}
	return nil
}

// templateName content-addresses the template: its name derives from everything
// the build bakes in, so a stale template is never silently reused.
func templateName(providerDir, serverDir string) (string, error) {
	h := sha256.New()
	for _, f := range []string{"osworld.Dockerfile", "build_template.py"} {
		content, err := os.ReadFile(filepath.Join(providerDir, f))
		if err != nil {
			return "", err
		}
		h.Write(content)
	}
	if err := hashTree(serverDir, h, ""); err != nil {
		return "", err
	}
	return "osworld-" + hex.EncodeToString(h.Sum(nil))[:8], nil
}

// installProvider copies the provider in and wraps the benchmark's factory so
// `gravix` resolves — appended once, independent of upstream's factory layout.
func installProvider(guide string) error {
	guide = filepath.Clean(filepath.Join(here, ".."))
	providerSrc := filepath.Join(guide, "provider")
	providerDst := filepath.Join(upstream, "desktop_env", "providers", "gravix")
	os.RemoveAll(providerDst)
	if err := copyTree(providerSrc, providerDst); err != nil {
		return fmt.Errorf("copy provider: %w", err)
	}
	verifySrc := filepath.Join(guide, "verify", "verify_tasks.py")
	verifyDst := filepath.Join(upstream, "gravix_verify_tasks.py")
	if err := copyFile(verifySrc, verifyDst); err != nil {
		return fmt.Errorf("copy verify: %w", err)
	}
	envPy := filepath.Join(upstream, "desktop_env", "desktop_env.py")
	src, err := os.ReadFile(envPy)
	if err != nil {
		return err
	}
	patched, err := markCleanStateProvider(string(src))
	if err != nil {
		return err
	}
	if err := os.WriteFile(envPy, []byte(patched), 0o644); err != nil {
		return err
	}
	initPath := filepath.Join(upstream, "desktop_env", "providers", "__init__.py")
	initSrc, err := os.ReadFile(initPath)
	if err != nil {
		return err
	}
	if strings.Contains(string(initSrc), registrationSentinel) ||
		regexp.MustCompile(`provider_name\s*==\s*["']gravix["']`).Match(initSrc) {
		return nil
	}
	registration := `
` + registrationSentinel + `
_upstream_create_vm_manager_and_provider = create_vm_manager_and_provider


def create_vm_manager_and_provider(provider_name: str, region: str, use_proxy: bool = False):
    if provider_name.lower().strip() == "gravix":
        from desktop_env.providers.gravix.manager import GravixVMManager
        from desktop_env.providers.gravix.provider import GravixProvider
        return GravixVMManager(), GravixProvider(region)
    return _upstream_create_vm_manager_and_provider(provider_name, region, use_proxy)
`
	f, err := os.OpenFile(initPath, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.WriteString(registration); err != nil {
		return err
	}
	fmt.Println("provider installed and registered")
	return nil
}

func copyFile(src, dst string) error {
	content, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, content, 0o644)
}

func copyTree(src, dst string) error {
	return filepathWalkCopy(src, dst)
}

func filepathWalkCopy(src, dst string) error {
	return fs.WalkDir(os.DirFS(src), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		target := filepath.Join(dst, p)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		return copyFile(filepath.Join(src, p), target)
	})
}

func findPython() string {
	for _, bin := range []string{"python3.12", "python3.11", "python3.10", "python3"} {
		out, err := capture(bin, "--version")
		if err != nil {
			continue
		}
		maj, min, ok := parsePythonVersion(out)
		if ok && supportedPython(maj, min) {
			return bin
		}
	}
	return ""
}

func hasUv() bool {
	_, err := capture("uv", "--version")
	return err == nil
}

// ensurePythonEnv builds a dedicated virtualenv: the benchmark pins torch and
// friends to versions that need Python 3.10–3.12, and modern distros forbid
// system-wide pip.
func ensurePythonEnv() error {
	marker := filepath.Join(venv, ".gravix-deps-installed")
	if _, err := os.Stat(marker); err == nil {
		fmt.Println("python environment: present, reusing")
		return nil
	}
	if _, err := os.Stat(py); err != nil {
		base := findPython()
		if base != "" {
			if err := run(base, "-m", "venv", venv); err != nil {
				return err
			}
		} else if hasUv() {
			if err := run("uv", "venv", "--seed", "--python", "3.12", venv); err != nil {
				return err
			}
		} else {
			return fmt.Errorf("need Python 3.10–3.12 on PATH, or uv (https://docs.astral.sh/uv/) to provision it")
		}
	}
	if err := run(py, "-m", "pip", "install", "--quiet", "--upgrade", "pip"); err != nil {
		return err
	}
	if err := runIn(upstream, py, "-m", "pip", "install", "--quiet", "-r", "requirements.txt", "gravixlayer"); err != nil {
		return err
	}
	if err := os.WriteFile(marker, []byte("ok\n"), 0o644); err != nil {
		return err
	}
	fmt.Println("python environment: ready")
	return nil
}

func ensureTemplate(template string) error {
	exists, err := templateExists(template)
	if err != nil {
		return err
	}
	if exists {
		fmt.Printf("template %s: exists, reusing\n", template)
		return nil
	}
	fmt.Printf("template %s: building — the one slow step, reused until the content changes\n", template)
	return runIn(upstream, py, "-m", "desktop_env.providers.gravix.build_template", "--name", template)
}

// laneBudgetMs is the wall-clock budget for one episode: a healthy step is
// seconds, so 45s per step plus five minutes of setup is generous. A lane that
// exceeds its budget is killed and its unfinished tasks are never scored.
func laneBudgetMs(taskCount, maxSteps int) int {
	return taskCount * (maxSteps*45_000 + 300_000)
}

func runLane(meta string, taskCount int, o options, lane int) error {
	budget := time.Duration(laneBudgetMs(taskCount, o.maxSteps)) * time.Millisecond
	args := []string{
		"run.py", "--provider_name", "gravix", "--headless",
		"--test_all_meta_path", meta, "--model", o.model, "--observation_type", o.observation,
		"--max_steps", strconv.Itoa(o.maxSteps), "--result_dir", filepath.Join(runs, fmt.Sprintf("lane-%d", lane)),
	}
	c := exec.Command(py, args...)
	c.Dir = upstream
	c.Stdout = os.Stdout
	c.Stderr = os.Stderr
	if err := c.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	select {
	case err := <-done:
		return err
	case <-time.After(budget):
		c.Process.Kill()
		<-done
		fmt.Printf("%s: lane exceeded its %dmin budget — killed; unfinished tasks are unscored\n", meta, int(budget.Minutes()))
		return nil
	}
}

// collect walks <result_dir>/<action_space>/<observation>/<model>/<domain>/<task>/
// — the benchmark writes result.txt, recording.mp4 and traj.jsonl per task.
func collect(o options) (map[string]any, error) {
	videos := filepath.Join(results, "videos")
	if err := os.MkdirAll(videos, 0o755); err != nil {
		return nil, err
	}
	scores := map[string]float64{}
	recorded := 0
	var walk func(dir string) error
	walk = func(dir string) error {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil // missing lanes are unscored, not fatal
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			p := filepath.Join(dir, entry.Name())
			resultFile := filepath.Join(p, "result.txt")
			if _, err := os.Stat(resultFile); err != nil {
				if err := walk(p); err != nil {
					return err
				}
				continue
			}
			domain := filepath.Base(filepath.Dir(p))
			task := entry.Name()
			content, _ := os.ReadFile(resultFile)
			score, err := strconv.ParseFloat(strings.TrimSpace(string(content)), 64)
			if err != nil {
				score = -1
			}
			scores[domain+"/"+task] = score
			for _, pair := range [][2]string{{"recording.mp4", ".mp4"}, {"traj.jsonl", ".traj.jsonl"}} {
				src := filepath.Join(p, pair[0])
				if _, err := os.Stat(src); err == nil {
					if err := copyFile(src, filepath.Join(videos, domain+"--"+task+pair[1])); err != nil {
						return err
					}
					if pair[0] == "recording.mp4" {
						recorded++
					}
				}
			}
		}
		return nil
	}
	if err := walk(runs); err != nil {
		return nil, err
	}
	scored := []float64{}
	for _, s := range scores {
		if s >= 0 {
			scored = append(scored, s)
		}
	}
	var successRate any
	if len(scored) > 0 {
		sum := 0.0
		for _, s := range scored {
			sum += s
		}
		successRate, _ = strconv.ParseFloat(fmt.Sprintf("%.4f", sum/float64(len(scored))), 64)
	} else {
		successRate = nil
	}
	commit, _ := captureIn(upstream, "git", "rev-parse", "HEAD")
	return map[string]any{
		"model":           o.model,
		"observation":     o.observation,
		"max_steps":       o.maxSteps,
		"tasks_scored":    len(scored),
		"success_rate":    successRate,
		"recordings":      recorded,
		"upstream_commit": commit,
		"ran_at":          time.Now().UTC().Format(time.RFC3339),
		"scores":          scores,
	}, nil
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required infrastructure secret.")
		os.Exit(1)
	}
	o, err := parseOptions(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	if o.clean {
		os.RemoveAll(upstream)
		fmt.Println("upstream clone and virtualenv removed; the template is server-side and kept")
		return
	}
	if keyEnv := modelKeyEnv(o.model); !o.verify && keyEnv != "" && os.Getenv(keyEnv) == "" {
		fmt.Fprintf(os.Stderr, "error: model %s needs %s — the benchmark's agent calls the model directly. Run --verify to check the infrastructure without one.\n", o.model, keyEnv)
		os.Exit(1)
	}

	if err := os.MkdirAll(results, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fail := func(err error) {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	if err := cloneUpstream(); err != nil {
		fail(err)
	}
	if err := installProvider(filepath.Join(here, "..")); err != nil {
		fail(err)
	}
	// Content-addressed unless the operator pinned a name explicitly.
	template := templateOverride
	if template == "" {
		template, err = templateName(
			filepath.Join(upstream, "desktop_env", "providers", "gravix"),
			filepath.Join(upstream, "desktop_env", "server"),
		)
		if err != nil {
			fail(err)
		}
	}
	os.Setenv("GRAVIX_OSWORLD_TEMPLATE", template)
	if err := ensurePythonEnv(); err != nil {
		fail(err)
	}
	if err := ensureTemplate(template); err != nil {
		fail(err)
	}

	if o.verify {
		// 1. Provider lifecycle: allocate → start → screenshot → accessibility
		//    tree → snapshot revert onto a fresh runtime → kill.
		if err := runIn(upstream, py, "-m", "desktop_env.providers.gravix.smoke_test"); err != nil {
			fail(err)
		}
		// 2. Real tasks through the benchmark's own environment and evaluator.
		if err := runIn(upstream, py, "gravix_verify_tasks.py", filepath.Join(results, "verify")); err != nil {
			fail(err)
		}
		fmt.Println("verify: infrastructure OK — results/verify/")
		return
	}

	metaRaw, err := os.ReadFile(filepath.Join(upstream, "evaluation_examples", "test_all.json"))
	if err != nil {
		fail(err)
	}
	all := map[string][]string{}
	if err := json.Unmarshal(metaRaw, &all); err != nil {
		fail(err)
	}
	selection := selectTasks(all, o.tasks, o.domain)
	if len(selection) == 0 {
		fail(fmt.Errorf("no tasks selected — unknown --domain %q", o.domain))
	}
	// Upstream's runner treats any existing result in a lane's result_dir as a
	// completed task and silently skips it — lanes are scratch space scoped to
	// one run.
	os.RemoveAll(runs)
	lanes := shard(selection, o.envs)
	selJSON, _ := json.Marshal(selection)
	fmt.Printf("selection: %s across %d lane(s)\n", selJSON, len(lanes))
	var wg sync.WaitGroup
	errs := make([]error, len(lanes))
	for i, s := range lanes {
		meta := fmt.Sprintf("evaluation_examples/gravix_lane_%d.json", i)
		laneJSON, _ := json.MarshalIndent(s, "", "  ")
		if err := os.WriteFile(filepath.Join(upstream, meta), append(laneJSON, '\n'), 0o644); err != nil {
			fail(err)
		}
		taskCount := 0
		for _, ids := range s {
			taskCount += len(ids)
		}
		wg.Add(1)
		go func(i int, meta string, taskCount int) {
			defer wg.Done()
			errs[i] = runLane(meta, taskCount, o, i)
		}(i, meta, taskCount)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			fail(err)
		}
	}

	summary, err := collect(o)
	if err != nil {
		fail(err)
	}
	summaryJSON, _ := json.MarshalIndent(summary, "", "  ")
	if err := os.WriteFile(filepath.Join(results, "summary.json"), append(summaryJSON, '\n'), 0o644); err != nil {
		fail(err)
	}
	brief := map[string]any{}
	for k, v := range summary {
		if k != "scores" {
			brief[k] = v
		}
	}
	briefJSON, _ := json.Marshal(brief)
	fmt.Printf("summary: %s\n", briefJSON)
}
