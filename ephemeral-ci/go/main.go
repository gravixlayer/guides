// Run a test suite inside a fresh, single-use microVM — ephemeral CI.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret. The machine is
// created for this run and destroyed in a finally — untrusted code never
// executes outside it, and nothing persists after it.
//
//	go run . --demo                                  self-contained demo
//	go run . --repo URL --ref SHA                    test a real revision
//	go run . --repo URL --ref SHA --cmd "npm test"
//
// The process exit code is the test suite's exit code — wire it into CI.
package main

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"time"
)

const template = "base-small"
const workdir = "/workspace/app"
const setupTimeoutS = 180
const testTimeoutS = 600

var demoProject = map[string]string{
	"calc.py":           "def add(a, b):\n    return a + b\n\ndef div(a, b):\n    return a / b\n",
	"test_calc.py":      "from calc import add, div\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_div():\n    assert div(10, 2) == 5\n",
	"requirements.txt":  "pytest==8.3.4\n",
}

var demoOrder = []string{"calc.py", "test_calc.py", "requirements.txt"}

type args struct {
	demo bool
	repo string
	ref  string
	cmd  string
}

func parseArgs(argv []string) args {
	get := func(k string) string {
		for i, v := range argv {
			if v == k && i+1 < len(argv) {
				return argv[i+1]
			}
		}
		return ""
	}
	has := func(k string) bool {
		for _, v := range argv {
			if v == k {
				return true
			}
		}
		return false
	}
	cmd := get("--cmd")
	if cmd == "" {
		cmd = "python -m pytest -q"
	}
	return args{demo: has("--demo") || has("--ci"), repo: get("--repo"), ref: get("--ref"), cmd: cmd}
}

var repoRe = regexp.MustCompile(`^(https://|git@)[A-Za-z0-9._~:/@-]+$`)
var refRe = regexp.MustCompile(`^[A-Za-z0-9._/-]{1,255}$`)

// validateRepo — clone URLs: https or ssh-style git remotes, never an option-like string.
func validateRepo(repo string) error {
	if !repoRe.MatchString(repo) {
		return fmt.Errorf("invalid --repo: %q", repo)
	}
	return nil
}

// validateRef — revisions: a commit SHA or a git ref name; never an option-like string.
func validateRef(ref string) error {
	if len(ref) == 0 || ref[0] == '-' || !refRe.MatchString(ref) || regexp.MustCompile(`\.\.`).MatchString(ref) {
		return fmt.Errorf("invalid --ref: %q", ref)
	}
	return nil
}

// sandbox is the injected surface — tests substitute a scripted fake.
type sandbox interface {
	WriteFile(path, content string) error
	RunCommand(command string, timeoutSeconds int, workingDir string, args ...string) (stdout, stderr string, exitCode int, err error)
	Kill() error
	RuntimeID() string
}

func checked(sb sandbox, step, command string, timeout int, workingDir string, cmdArgs ...string) error {
	_, stderr, exitCode, err := sb.RunCommand(command, timeout, workingDir, cmdArgs...)
	if err != nil {
		return fmt.Errorf("%s failed: %w", step, err)
	}
	if exitCode != 0 {
		return fmt.Errorf("%s failed (exit %d): %s", step, exitCode, tail(stderr, 1500))
	}
	return nil
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

func prepare(sb sandbox, a args) error {
	if a.demo {
		for _, name := range demoOrder {
			if err := sb.WriteFile(workdir+"/"+name, demoProject[name]); err != nil {
				return err
			}
		}
		return checked(sb, "dependency install", "python3", setupTimeoutS, workdir, "-m", "pip", "install", "-q", "-r", "requirements.txt")
	}
	if err := checked(sb, "clone", "git", setupTimeoutS, "", "clone", "--quiet", "--", a.repo, workdir); err != nil {
		return err
	}
	return checked(sb, "checkout", "git", setupTimeoutS, workdir, "checkout", "--quiet", a.ref)
}

// run — the whole lifecycle given a machine: prepare, run the suite, destroy
// the machine even when the suite crashes. Tests drive it with a fake.
func run(sb sandbox, a args) int {
	started := time.Now()
	defer func() {
		if err := sb.Kill(); err != nil {
			fmt.Fprintf(os.Stderr, "cleanup failure: %v\n", err)
		}
		fmt.Printf("runtime %s: destroyed\n", sb.RuntimeID())
	}()
	if err := prepare(sb, a); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Printf("running tests: %s\n", a.cmd)
	// The test command is the pipeline author's own configuration — it runs
	// through a shell on purpose, inside the single-use machine.
	stdout, stderr, exitCode, err := sb.RunCommand("sh", testTimeoutS, workdir, "-c", a.cmd)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	fmt.Print(tail(stdout, 4000))
	if stderr != "" {
		fmt.Fprint(os.Stderr, tail(stderr, 1500))
	}
	fmt.Printf("elapsed: %.1fs, test exit: %d\n", time.Since(started).Seconds(), exitCode)
	return exitCode
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	a := parseArgs(os.Args[1:])
	if !a.demo {
		if a.repo == "" || a.ref == "" {
			fmt.Fprintln(os.Stderr, "error: either --demo or both --repo and --ref are required")
			os.Exit(1)
		}
		// Validate before any machine exists — rejected input never costs a runtime.
		if err := validateRepo(a.repo); err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			os.Exit(1)
		}
		if err := validateRef(a.ref); err != nil {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			os.Exit(1)
		}
	}
	sb, err := newSdkSandbox(context.Background())
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("runtime %s: created (%s)\n", sb.RuntimeID(), template)
	os.Exit(run(sb, a))
}
