# CI where the machine exists for exactly one pull request

You finish this guide with continuous integration in which every pull request's
test suite executes inside a microVM created for that run and destroyed
afterwards — on every path, including failure. Untrusted PR code never executes
on a machine you own, there is nothing to clean up because there is nothing
left, and a compromised run yields an attacker a VM that no longer exists.

*Gravix Layer engineering — December 2026 · Repository: `ephemeral-ci/`*

**Contents** · [The problem](#the-problem) · [The shape of the solution](#the-shape-of-the-solution) · [The runner](#the-runner) · [Wiring it into GitHub](#wiring-it-into-github) · [What comes out](#what-comes-out) · [Parallelism and cost](#parallelism-and-cost) · [Tradeoffs and limitations](#tradeoffs-and-limitations) · [Reproduction](#reproduction)

## The problem

CI runners execute untrusted code by design — that is what a pull request is.
The standard answers all have a residue problem: shared runners leak state
between jobs and have been the escalation point in real supply-chain incidents;
self-hosted runners accumulate whatever the last thousand builds left behind;
container-based isolation shares a kernel with the host it is protecting you from.
The harder question is not isolation during the run — it is what exists after it.

## The shape of the solution

```mermaid
sequenceDiagram
    participant GH as GitHub (pull request)
    participant CI as Actions runner (thin)
    participant GL as Gravix runtime (single-use microVM)
    GH->>CI: PR opened / synchronized
    CI->>GL: create(template)
    CI->>GL: clone repo @ PR head SHA
    CI->>GL: run test suite
    GL-->>CI: exit code + output
    CI->>GL: kill — always, in finally
    CI-->>GH: check result
```

The Actions runner becomes a thin orchestrator that executes nothing itself.
The microVM is created per run — boot measured in milliseconds-to-seconds, not
the minutes of a provisioned runner — and destroyed in a `finally`, so teardown
is not a cleanup step that can fail; it is the absence of a machine.

## The runner

`python/main.py` is the whole thing — deliberately small enough to read in one
sitting. The core is twelve lines:

```python
sandbox = client.runtime.create(template="base-small")
try:
    sandbox.run_cmd(command="git", args=["clone", "--quiet", repo, "app"])
    sandbox.run_cmd(command="bash", args=["-lc", f"cd app && git checkout -q {ref}"])
    proc = sandbox.run_cmd(command="bash", args=["-lc", f"cd app && {cmd}"])
    return proc.exit_code          # the test suite's exit code is your CI result
finally:
    sandbox.kill()                 # destroyed on every path, including failure
```

Try it without any repository at all — demo mode generates a tiny project with a
real pytest suite and runs it end-to-end:

```bash
export GRAVIXLAYER_API_KEY=...
cd ephemeral-ci/python
python main.py --demo
```

Then against a real revision:

```bash
python main.py --repo https://github.com/your-org/your-repo.git --ref $SHA --cmd "npm test"
```

## Wiring it into GitHub

`python/pr-ci.yml` is a drop-in workflow. It checks out only the runner script,
never the PR code; the PR head's clone URL and SHA are passed into the microVM,
and the suite's exit code becomes the check result. Fork-PRs get the same
isolation as everything else — there is no privileged runner to protect, so
there is no need to gate them.

## What comes out

The artifact is a real green (or honestly red) check on a real pull request,
backed by the run log. Nightly verification of this guide produces exactly that
and commits the transcripts to `results/` — inspect them before running anything.

## Parallelism and cost

Each VM exists only for the suite's duration — you pay for test time, not for
idle runners. Matrix strategies fan out as parallel VMs, one per cell, with no
runner pool to size; twenty parallel cells cost the same total machine-seconds
as twenty sequential ones, compressed into the duration of one.

## Tradeoffs and limitations

Honest ones. Cold-start cost is real — seconds per run — and for suites measured
in seconds it can dominate; bake dependencies into a template and boot from a
snapshot to amortize it. There is no Docker daemon inside the VM today: suites
that orchestrate containers (docker-compose integration tests) need the
natively-installed equivalent, or service dependencies baked into the template.
Caching is your design decision — the machine is empty by construction, so
dependency caches live in the template or a mounted bucket, never in the machine.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/ephemeral-ci/python
export GRAVIXLAYER_API_KEY=...
python main.py --demo
```

Language ports (TypeScript, Go) are tracked in [../TRACKING.md](../TRACKING.md).
