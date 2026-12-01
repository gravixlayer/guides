# Evaluating computer-use agents on OSWorld, without owning a single machine

You finish this guide with a defensible benchmark result: OSWorld tasks executing
inside cloud agent computers, each task booting from an identical restored
snapshot, every run captured on video, scores computed by the benchmark's own
evaluator — and no KVM, no QEMU, no Docker, and no desktop hardware anywhere in
your possession.

*Gravix Layer engineering — December 2026*
*Repository: you are in it — `osworld-evaluation/` — everything below runs from here.*

**Contents** · [The problem](#the-problem) · [What a runtime replaces](#what-a-runtime-replaces) · [How the pieces connect](#how-the-pieces-connect) · [Running it](#running-it) · [What comes out](#what-comes-out) · [Parallel execution](#parallel-execution) · [Tradeoffs and limitations](#tradeoffs-and-limitations) · [Reproduction and citation](#reproduction-and-citation)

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
npm install && npm start           # 3-task smoke subset
npm start -- --domain chrome       # every Chrome task
npm start -- --tasks 50 --envs 5   # a serious subset, five parallel lanes
```

The harness provisions everything else itself, idempotently: it clones upstream
OSWorld into `_upstream/` (recording the exact commit), installs the provider,
installs the benchmark's Python dependencies once, builds the `osworld` template
on first run (the one slow step — the template is then reused permanently),
writes your task selection as a standard benchmark meta file, and invokes the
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

Measured numbers from our verification runs are committed to this directory as
they are produced; we do not print numbers we have not measured.

## Parallel execution

Upstream `run.py` drives one environment at a time, so lanes are separate
processes: `--envs N` shards your selection round-robin into N meta files and
runs N harness processes concurrently — the provider mints independent local
ports per runtime precisely so lanes never collide, and snapshot restore per
task means every lane boots from byte-identical state. The parallelism ceiling
is your quota, not your hardware: machines are cheap to start and tasks are
independent, so a 369-task full evaluation parallelizes as far as you let it.

## Tradeoffs and limitations

Honest ones. First runs pay the template build once. Snapshot restore replaces
the runtime rather than rolling it back in place — the fresh machine is a new
allocation, which is more isolation than in-place revert and costs a few seconds
per task. The benchmark's Windows/macOS tasks are out of scope: our desktop is
Linux today. And a benchmark score is evidence about an agent, not a guarantee —
OSWorld-Verified exists precisely because task quality varies; read results
accordingly.

## Reproduction and citation

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/osworld-evaluation/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start -- --domain chrome
```

OSWorld is the work of the XLANG Lab and collaborators:

> Xie et al., *OSWorld: Benchmarking Multimodal Agents for Open-Ended Tasks in
> Real Computer Environments* — [github.com/xlang-ai/OSWorld](https://github.com/xlang-ai/OSWorld), Apache-2.0.

The provider in `provider/` is original Gravix Layer code, MIT-licensed, being
prepared for upstream contribution. Language ports (TypeScript, Go) are tracked
in [../TRACKING.md](../TRACKING.md).
