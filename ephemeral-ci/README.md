# Ephemeral CI Runners

You finish this guide with continuous integration in which every pull
request's test suite runs inside a microVM created for that run and destroyed
afterwards, on every path including failure. Untrusted PR code never executes
on a machine you own, and there is nothing to clean up because nothing is left.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set ephemeral-ci && cd ephemeral-ci/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start -- --demo
```

**Contents** · [The problem](#the-problem) · [The shape of the solution](#the-shape-of-the-solution) · [The runner](#the-runner) · [Measured runs](#measured-runs) · [Wiring it into GitHub](#wiring-it-into-github) · [Sizing and shaping the worker](#sizing-and-shaping-the-worker) · [Reproduction](#reproduction)

## The problem

A CI runner executes untrusted code by design — that is what a pull request
is. The usual answers leave residue. Shared runners carry state between jobs.
Self-hosted runners accumulate whatever the last thousand builds left behind.
Container isolation shares a kernel with the host it protects. The harder
question is not isolation during the run; it is what still exists after it.

## The shape of the solution

```mermaid
sequenceDiagram
    participant GH as GitHub (pull request)
    participant CI as Actions runner (orchestrates only)
    participant VM as Gravix runtime (single-use microVM)
    GH->>CI: pull_request_target (opened / synchronize)
    CI->>CI: validate clone URL and SHA
    CI->>VM: create
    CI->>VM: git clone · git checkout SHA · run test command
    VM-->>CI: exit code + output
    CI->>VM: kill (finally — every path)
    CI-->>GH: check result = the suite's exit code
```

The Actions runner never executes pull-request code. It passes two validated
strings into the microVM — the PR head's clone URL and commit SHA — and
everything untrusted happens inside the single-use machine.

## The runner

[`typescript/main.ts`](typescript/main.ts) is the tested library, about 120
lines; [`typescript/cli.ts`](typescript/cli.ts) is the eight-line executable
shim over it. The core, verbatim:

```typescript
const sandbox = await new GravixLayer().runtime.create({ template: TEMPLATE });
try {
  await prepare(sandbox, a); // git clone -- <url> · git checkout <sha>, as argument arrays
  const proc = await sandbox.runCmd("sh", { args: ["-c", a.cmd], workingDir: WORKDIR, timeout: TEST_TIMEOUT_S });
  return proc.exitCode;      // the suite's exit code is the CI result
} finally {
  await sandbox.kill();      // destroyed on every path, including failure
}
```

Three details carry the safety:

- **Input is validated before any machine exists.** The clone URL must be an
  `https://` or `git@` remote and the ref a SHA or ref name; anything
  option-like (`--upload-pack=…`) or containing shell metacharacters is
  rejected, and a rejected run costs nothing.
- **Git runs from argument arrays, not shell strings**, with `--` before the
  URL, so a hostile ref can never become a flag or a command.
- **The test command runs through a shell on purpose.** It is the pipeline
  author's own configuration, and it executes inside the single-use machine.

## Measured runs

Four measured runs, executed exactly as written above. The
transcripts are committed verbatim in [`results/`](results/).

| Scenario | Outcome | Wall time (create → destroy) |
|---|---|---:|
| [`--demo`](results/typescript/demo.txt): generated project, 2 tests | 2 passed, exit 0 | 3.8 s |
| [Real repository](results/typescript/real-repo.txt): `pallets/itsdangerous@672971d`, install + full suite | 297 passed, exit 0 | 10.4 s |
| [Suite that collects nothing](results/typescript/failing-suite.txt): `-k nonexistent_test_name` | pytest exit 5, propagated | 9.4 s |
| [Hostile input](results/typescript/rejected-input.txt): `--repo "--upload-pack=touch /tmp/pwned"` | rejected, exit 1, no machine created | — |

Wall time is measured from the Gravix API call that creates the machine to
the one that destroys it, from a client in AWS `us-east-1`. The 3.8 s demo
includes installing pytest inside the machine. The real-repository run spends
about 1 s in the tests themselves and the rest in clone and dependency
install, which is the part a template removes.

## Wiring it into GitHub

1. Copy [`typescript/main.ts`](typescript/main.ts) and
   [`typescript/cli.ts`](typescript/cli.ts) into your repository as
   `scripts/gravixlayer-ci.ts` and `scripts/gravixlayer-ci-entry.ts` — or merge
   the shim's five lines into the library file if you prefer one artifact. They
   are self-contained and MIT-licensed; copying them is the intended use.
2. Copy [`typescript/pr-ci.yml`](typescript/pr-ci.yml) to
   `.github/workflows/pr-ci.yml` and set `--cmd` to your test command.
3. Add `GRAVIXLAYER_API_KEY` to the repository's Actions secrets.

The workflow triggers on `pull_request_target`, which runs the base branch's
workflow definition with access to secrets, including for pull requests from
forks. That trigger is normally dangerous, because a job that executes PR
code on the runner exposes those secrets to it. This job never does: it
checks out the *base* commit only, to reach the runner script, and hands the
PR head's clone URL and SHA to the microVM. The values travel through `env:`
rather than being expanded inside the script, so a crafted branch or
repository name cannot inject shell. The job holds `contents: read` and no
other permission.

## Sizing and shaping the worker

- **Templates eliminate repeat cost.** A run pays for clone and dependency
  install because the machine starts clean — which is the security property.
  For large dependency trees, bake them into a template once and point
  `TEMPLATE` at it: every run then starts with dependencies already present,
  still inside a machine built for that run alone. The snapshot guides in
  this repository show the measured version of that pattern.
- **Service-oriented suites install natively or bake in.** Suites that
  orchestrate additional services (databases, queues, browsers) install them
  directly in the machine or bake them into its template — one machine, one
  network namespace, everything the suite needs inside it.
- **Caches are deterministic by design.** Because nothing persists by
  construction, a cache that exists is one you chose: baked into the template
  or mounted from a bucket — never residue from a stranger's previous run.
- **The safety argument depends on one rule.** The workflow must never check
  out or execute the PR head on the runner. The comment at the top of
  `pr-ci.yml` states this where the next editor will see it.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/ephemeral-ci
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install)
(cd typescript && npm start -- --demo)
(cd typescript && npm start -- --repo https://github.com/pallets/itsdangerous.git \
  --ref 672971d66a2ef9f85151e53283113f33d642dabd \
  --cmd "pip install -q -e . pytest freezegun && python -m pytest -q")
(cd typescript && npm test)  # unit tests: argument parsing and input validation

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py --demo)

# go — same guide, same evidence
(cd go && go run . --demo)
```
