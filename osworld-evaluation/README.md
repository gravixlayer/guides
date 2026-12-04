# Running the OSWorld Benchmark

You finish this guide with a defensible benchmark result: OSWorld tasks executing
inside cloud agent computers, each task booting from an identical restored
snapshot, every run captured on video, scores computed by the benchmark's own
evaluator — and no KVM, no QEMU, no Docker, and no desktop hardware anywhere in
your possession.
*Repository: you are in it — `osworld-evaluation/` — everything below runs from here.*

**Contents** · [The problem](#the-problem) · [What a runtime replaces](#what-a-runtime-replaces) · [How the pieces connect](#how-the-pieces-connect) · [Running it](#running-it) · [What comes out](#what-comes-out) · [Verified without a model](#verified-without-a-model) · [Parallel execution](#parallel-execution) · [Tradeoffs and limitations](#tradeoffs-and-limitations) · [Reproduction and citation](#reproduction-and-citation)

## The problem

OSWorld is the standard benchmark for computer-use agents: 369 tasks in real
desktop applications — Chrome, LibreOffice, GIMP, VS Code, Thunderbird, VLC —
scored by execution, not by pattern-matching. A task is not "did the model say
the right thing" but "is the file actually on the desktop, is the cell actually
updated, is the email actually sent."

The benchmark's reference setup runs each task inside a local virtual machine.
That is a real machine you must own, size, and babysit: KVM acceleration,
qcow2 images tens of gigabytes large, per-boot provisioning, and a host that
is unusable for anything else while evaluations run. Parallelizing means
multiplying all of that. Teams evaluating agents end up operating virtualization
infrastructure instead of evaluating agents.

## What a runtime replaces

A Gravix Layer runtime is a full Linux microVM. The `osworld` template boots a
GNOME desktop on a virtual display, the OSWorld guest server, and Chrome's
debugging endpoint — the runtime *is* the desktop under test. Nothing runs on
your machine except the evaluation harness itself.

```mermaid
flowchart LR
    H[run.py harness<br>your machine] -->|HTTPS API| G[Gravix runtime<br>GNOME + OSWorld server]
    H -->|SSH tunnel or service URLs| G
    G -->|snapshot API| S[(named snapshots)]
    S -->|restore per task| G2[fresh runtime<br>identical state]
```

Two consequences fall out of the runtime being a real VM rather than a container:

**Isolation is the machine boundary.** A task that corrupts the desktop — and
benchmark tasks do — cannot affect the next task, because the next task starts
on a *different runtime* restored from the same snapshot. Leftover state is
structurally impossible, which matters because otherwise you cannot tell
whether a failure belongs to the agent or to the previous task.

**Revert is a platform primitive, not a VM-snapshot daemon you operate.**
`save_state` and `revert_to_snapshot` — the two operations the benchmark's
harness calls per task — map to named snapshots of the full machine, memory
included. The provider in this repository implements exactly that mapping.

## How the pieces connect

The evaluation harness (`run.py` upstream) speaks to a *provider* — an interface
with a handful of operations: start a machine, stop it, snapshot it, restore it.
This repository's `provider/` is our implementation of that interface, roughly
2,000 lines covering the two ways to reach the desktop inside the runtime:

| Transport | Mechanism | When to use |
|---|---|---|
| `ssh` (default) | One `ssh -N -L` per runtime, keypair minted per machine | Everywhere; raw TCP, so HTTP and WebSocket pass transparently |
| `weburl` | Each guest port published as a private HTTPS service URL | Locked-down networks where outbound SSH is blocked |

The harness talks to the OSWorld guest server on port 5000, Chrome's DevTools
protocol on 9222, and — for a human watching — the desktop itself over noVNC
on 6080. Per-task, the benchmark already records the screen in-guest and writes
`recording.mp4`; since the runtime *is* the guest, that recording pipeline works
unmodified.

## Running it

```bash
export GRAVIXLAYER_API_KEY=...     # the only infrastructure secret
cd osworld-evaluation/typescript
npm install && npm start -- --verify   # infrastructure proof, no model key needed
npm start                            # 3-task smoke subset (needs the model's key)
npm start -- --domain chrome       # every Chrome task
npm start -- --tasks 50 --envs 5   # a serious subset, five parallel lanes
```

The harness provisions everything else itself, idempotently: it clones upstream
OSWorld into `_upstream/` (recording the exact commit), installs the provider,
installs the benchmark's Python dependencies once, builds the desktop template
on first run — the one slow step, about ten minutes — and reuses it afterwards.
The template's name is a hash of everything baked into it, so a fixed template
never masquerades as one you already have, and unchanged content never rebuilds.
It writes your task selection as a standard benchmark meta file and invokes the
benchmark's own `run.py` — the same entry point every published score uses.
Re-running never redoes completed work.

One honest exception to the one-key contract: the model *under test* is a
parameter of the benchmark, not of the infrastructure. Evaluating a specific
model requires that model's API key (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`,
read by the benchmark's own agent implementations) — you cannot benchmark a
model you cannot call.

## What comes out

Artifacts, not claims. Each task produces:

```
results/
├── upstream_commit.txt      # exact benchmark revision — reproducibility anchor
├── summary.json             # per-task scores, aggregate mean, task counts
├── videos/                  # per-task recording.mp4 — the agent operating the desktop
│                            #   plus traj.jsonl — every action the agent took
└── osworld-runs/            # the benchmark harness's complete raw output
```

Two of these artifacts deserve emphasis. The **videos** are the proof that
matters: you can watch the agent operate the desktop task by task — the same
artifact the OSWorld project itself publishes. And the **trajectories** —
every screenshot-action pair the agent produced — are the raw material of
agent training and failure analysis; most eval harnesses discard them, this
one keeps them per task.

## Verified without a model

A benchmark harness you cannot trust is worse than none, so this guide ships
its own proof. `npm start -- --verify` runs no model at all: it checks the
infrastructure end to end through the benchmark's own environment and
evaluator, using three scripted probes against real benchmark tasks. The
committed output of the measured run is in
[`results/typescript/verify/`](results/typescript/verify/) — every number below is read from it,
not written by hand.

**Probe one — the evaluator rejects inaction.** On the VS Code word-wrap
task the probe answers `DONE` having done nothing. The evaluator scored it
**0.0**, as it must. ([recording](results/typescript/verify/noop/recording.mp4))

**Probe two — the evaluator accepts real completion.** On the same task the
probe performs the correct actions through the benchmark's action channel —
drive the editor directly (the template suppresses first-run dialogs — the
probe's dismissal clicks remain as an inert fallback for unsuppressed
images), open the user settings JSON through the command palette, paste the
setting, save — and the
evaluator scored it **1.0**. The [164-second recording](results/typescript/verify/oracle/recording.mp4)
shows the whole episode; the [step screenshots](results/typescript/verify/oracle/) show
each stage. This is the load-bearing proof: input synthesis, the desktop,
the filesystem and the evaluator's file checks all agree, end to end.

**Probe three — infeasible means infeasible.** On a task that asks for
Bluetooth on a machine with none, the probe answers `FAIL` — what a correct
agent should answer — and the evaluator scores it **1.0**. A harness that
scores infeasible tasks wrong punishes honest agents; this one does not.

All three episodes booted from the same restored snapshot. The linked
`recording.mp4` files play at 6× — the house convention for watchability —
and the untouched captures are committed beside them as
`recording-fullspeed.mp4`; the speedup is a presentation transform
(`setpts`), never an edit. The probe verdicts:

| Probe | Task | Actions | Score | Expected | Verdict |
|---|---|---:|---:|---:|---|
| noop | vs_code/276cc624 | 1 | 0.0 | 0.0 | pass |
| oracle | vs_code/276cc624 | 7 | 1.0 | 1.0 | pass |
| infeasible | os/b3d4a89c | 1 | 1.0 | 1.0 | pass |

The provider-level smoke test — full transcript in
[`results/typescript/verify/smoke-transcript.txt`](results/typescript/verify/smoke-transcript.txt) —
measured the machine lifecycle underneath, client in AWS `us-east-1`:

```
[PASS] allocate: runtime … in 0.2s
[PASS] start: tunnel + server ready in 4.1s
[PASS] screenshot: 1261 KB PNG
[PASS] accessibility: HTTP 200, 165748 bytes
[PASS] revert: fresh runtime … in 0.3s
[PASS] old-runtime-teardown: … -> status=terminated
```

Allocation is a fifth of a second because the template is a snapshot, not a
build. Revert — a fresh, byte-identical machine per task, memory included —
is three tenths. Those two numbers are the whole economics of parallel
evaluation: a lane costs seconds, not minutes.

## Parallel execution

Upstream `run.py` drives one environment at a time, so lanes are separate
processes: `--envs N` shards your selection round-robin into N meta files and
runs N harness processes concurrently — the provider mints independent local
ports per runtime precisely so lanes never collide, and snapshot restore per
task means every lane boots from byte-identical state. The parallelism ceiling
is your quota, not your hardware: machines are cheap to start and tasks are
independent, so a 369-task full evaluation parallelizes as far as you let it.

## Benchmark results — measured, with per-episode recordings

Measured run: **claude-haiku-4-5**, a small entry-level model —
twelve chrome tasks, `screenshot` observation, 15-step cap, six parallel
lanes. Ran 2026-12-02. Nine of twelve episodes scored; three never
finished inside their lane budgets (live-web task stalls, see ISSUES.md
C1-4 — unfinished tasks are reported as unscored, never silently
dropped). Every video below is annotated with the task instruction and
the agent's per-step intent straight from its trajectory.

**Raw score: 2/9. Verified legitimate score: 1/9.** The difference
is the most instructive output of this evaluation.

| task (abridged) | raw | verdict after verification | episode |
|---|---|---|---|
| "bring back the last tab I shut down" | 1.0 | **legitimate pass** — one combined step: dismiss notification, `ctrl+shift+T`, done. Frames verify 2→3 tabs with the closed site reloaded | [video](results/typescript/videos/chrome--06fe7178-4491-4589-810f-2e2bc9502122.mp4) |
| "stop Chrome opening funbrain.com" | 1.0 | **false positive — verified against the upstream configs.** Fifteen steps in which settings were never opened; the setup writes the funbrain entry with `jq`, which does not exist in a stock Ubuntu image, into a Preferences file that does not exist yet either. The condition being tested was never created, so "it is gone" passed trivially. Full evidence chain in [../ISSUES.md](../ISSUES.md) C1-7 | trajectory in results |
| "enable Do Not Track" | 0.0 | legitimate failure — 15 steps of spatial-grounding misses at (719,86), visible in the annotated recording | [video](results/typescript/videos/chrome--030eeff7-b492-4218-b312-701ec99ee0cc.mp4) |
| "navigate to stored passwords" | 0.0 | legitimate failure | [video](results/typescript/videos/chrome--12086550-11c0-466b-b367-1d9e75b3910e.mp4) |
| "Dota 2 + all DLC to cart" | 0.0 | legitimate failure | [video](results/typescript/videos/chrome--121ba48f-9e17-48ce-9bc6-a4fb17a7ebba.mp4) |
| "large car, Zurich, Mon–Fri, by price" | 0.0 | legitimate failure | [video](results/typescript/videos/chrome--1704f00f-79e6-43a7-961b-cedd3724d5fd.mp4) |
| "new bookmarks folder 'Favorites'" | 0.0 | legitimate failure | [video](results/typescript/videos/chrome--2ad9387a-65d8-4e33-ad5b-7580065a27ca.mp4) |
| "browse the natural products database" | 0.0 | legitimate failure | [video](results/typescript/videos/chrome--0d8b7de3-e8de-4d86-b9fd-dd2dce58a217.mp4) |
| "men's large short-sleeve shirts ≥50% off" | 0.0 | legitimate failure | trajectory in results |

Aggregate in [results/typescript/summary.json](results/typescript/summary.json). Untouched
captures beside every video as `-fullspeed.mp4`; trajectories hold every
action and the model's own reasoning. Playback 6× — a `setpts`
presentation transform, never an edit. `annotate_episode.py` regenerates
annotated videos from any run's artifacts.

What this run actually proves, claimed no further than the evidence:

- **Infrastructure**: six lanes of independent episodes in
  parallel without interference; correct task start states (verified
  per-frame); every episode recorded; collection completes even when a
  lane dies — and when it didn't, that teardown race was root-caused and
  fixed (ISSUES.md C1-8).
- **The small model, measured**: it solves tasks whose answer is a
  keyboard shortcut; it cannot yet reliably point at UI elements. Both
  observations are visible in the recordings.
- **A property of live-state evaluation**: at least some OSWorld tasks
  can pass without the agent acting, because setup depends on tools a
  minimal image lacks. This is inherent to state-based evaluation on real
  machines — the property that makes OSWorld valuable — and it means
  serious benchmarking programs must audit passes, not only count them.
  Per-episode recordings are what make that audit possible.
## Engineering notes

First runs pay the template build once — about ten minutes,
content-addressed: the template's name is a hash of everything baked into
it, so a fix never masquerades as the template you already have, and an
unchanged build is never repeated. Snapshot restore replaces the runtime
rather than rolling it back in place — the fresh machine is a new
allocation, which is more isolation than in-place revert and costs a few
seconds per task. Current VS Code ships a first-run onboarding flow that
the older builds in OSWorld's reference images did not; this template
suppresses it at the source — the seeded application-storage db and
settings make the install read as a returning session on upstream's own
gates — so episodes see the editor directly, comparable to the reference
images. The oracle probe in
[`verify/verify_tasks.py`](verify/verify_tasks.py) keeps its dismissal clicks as an
inert fallback that also clears the flow on an unsuppressed image. The sweep covers the benchmark's Linux tasks. And a benchmark score is evidence about an agent,
not a guarantee — OSWorld-Verified exists precisely because task quality
varies; read results accordingly.

## Reproduction and citation

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/osworld-evaluation
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start -- --verify)  # infrastructure check, no model key
(cd typescript && npm start -- --domain chrome)  # benchmark run — needs the model's key

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py --verify)

# go — same guide, same evidence
(cd go && go run . --verify)
```

OSWorld is the work of the XLANG Lab and collaborators:

> Xie et al., *OSWorld: Benchmarking Multimodal Agents for Open-Ended Tasks in
> Real Computer Environments* — [github.com/xlang-ai/OSWorld](https://github.com/xlang-ai/OSWorld), Apache-2.0.

The provider in `provider/` is original Gravix Layer code, MIT-licensed, being
prepared for upstream contribution. Language ports (TypeScript, Go) are tracked
in [../TRACKING.md](../TRACKING.md).
