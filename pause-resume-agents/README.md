# Pause and Resume Agents

You finish this guide with proof that a running machine can be suspended
mid-computation and resumed exactly where it stopped: an in-memory counter's
sequence unbroken across the pause boundary, the guest clock frozen for the
entire paused interval, verified against the live platform.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set pause-resume-agents && cd pause-resume-agents/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [The experiment](#the-experiment) · [The measured proof](#the-measured-proof) · [Why this proof is honest](#why-this-proof-is-honest) · [Reproduction](#reproduction)

## The problem

Stateful agents do not fit in a request-response world. A multi-day research
run, an agent waiting on a human approval, a training-data generation sweep —
these accumulate state in memory: open files, network connections, the exact
instruction pointer of a computation. The conventional answers all lose
something. Keeping the machine running pays for idle hours. Checkpointing to
disk requires the application to know how to serialize itself — most programs
cannot. Restarting means re-running hours of work and hoping the world has
not changed underneath.

The structural answer is to freeze the machine itself: memory, processes,
clock — everything — and resume it later as if no time passed inside.

## The experiment

The implementation is a single TypeScript program, excerpts verbatim from
`typescript/main.ts`. It designs the strongest honest test of the semantics:

1. **A workload whose state lives only in memory.** A counter process keeps
   its sequence in RAM — never re-reads its own output file. If the machine
   were restarted instead of resumed, the sequence would restart at 1. The
   file is the evidence log, not the state.
2. **Guest-monotonic timestamps.** Each line records the machine's monotonic
   clock. If time inside freezes during the pause, the log's timestamps show
   no gap — while wall clock outside measurably passes.
3. **Pause, wait, resume.** Fifteen seconds of wall clock with the machine
   suspended.

```typescript
await sandbox.pause();
await sleep(a.pauseSeconds * 1000);
await sandbox.resume();
```

## The measured proof

Measured run, full transcript in [`results/typescript/pause-resume-proof.txt`](results/typescript/pause-resume-proof.txt):

```
evidence lines: 61
sequence unbroken across pause: true
guest clock frozen while paused: true (max gap 0.22s vs 15.5s wall)
verdict: PROOF HOLDS
```

Two independent measurements, one conclusion. **Sequence continuity** — the
counter resumed at exactly the next integer: memory survived. **Clock
freeze** — the largest timestamp gap in 61 lines is 0.22 s (the tick interval
is 0.2 s) while 15.5 s of wall clock passed: the machine's time stopped. The
process did not checkpoint, restart, or reconnect. It simply never knew.

## Why this proof is honest

- The state under test is **in memory only** — a disk-backed fake would pass
  even a restart. The sequence-in-RAM design makes restart failure-visible.
- The clock check is independent of the sequence check. Either could fail
  alone; both passing is the conjunction the feature claims.
- The analysis code is in the repo (`analyzeLog`), unit-tested against both
  passing and adversarial logs — including a forged log with a restarted
  sequence, which it correctly rejects.
- The machine is destroyed afterwards, with kill failure surfaced rather than
  swallowed — the same residue discipline as every guide in this repository.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/pause-resume-agents
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start)  # the proof, ~30 seconds end to end
(cd typescript && npm start -- --pause-seconds 60)  # longer freeze, same proof shape
(cd typescript && npm test)  # including adversarial-log rejection

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py)

# go — same guide, same evidence
(cd go && go run .)
```

The verifier exits non-zero if either condition fails — the proof is
machine-checkable, not narrative.
