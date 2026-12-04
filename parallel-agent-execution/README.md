# Parallel Agent Execution

You finish this guide with a workload that is prepared once — dataset,
processor, dependencies — inside a single runtime, then forked into identical
workers that execute in parallel, with a measured scaling curve as the output
artifact. The measured run below processed 10 shards over 1, 2, 5, and 10 workers
in one sweep, with zero machines left behind.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set parallel-agent-execution && cd parallel-agent-execution/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [How it works](#how-it-works) · [Measured fork scaling](#measured-fork-scaling--the-headline-artifact) · [Measured workload scaling](#measured-workload-scaling) · [Sizing the fan-out](#sizing-the-fan-out) · [Reproduction](#reproduction)

## The problem

Batch work — document processing, test sharding, dataset transformation,
benchmark sweeps — arrives all at once and is embarrassingly parallel. The
conventional answer is a fleet of workers, and the cost is in the preparation:
every worker needs the same dependencies, the same input state, the same
configuration. Orchestrators solve this with container images and registries;
the fleet then boots cold and re-pulls or re-builds the same state N times, and
the fan-out cost grows with the parallelism you bought it for.

The structural answer is to prepare **once** and copy the machine itself.

## How it works

The implementation is a single TypeScript program, ~180 lines, excerpts below
verbatim from `typescript/main.ts`. Five stages:

**1. Prepare one parent.** The dataset and processor are written into one
runtime. This happens exactly once regardless of fleet size.

**2. Fork.** One call copies the machine byte-for-byte — dataset, processor,
working directory, everything — into N-1 identical children:

```typescript
const response = await parent.fork({ count: workers - 1 });
const infos = response.children.filter((c): c is { runtimeId: string } =>
  typeof (c as { runtimeId?: string }).runtimeId === "string");
for (const info of infos) children.push(await client.connect(info.runtimeId));
```

Nothing is re-uploaded. The children return as runtime infos; `connect` binds
each one a full handle in the same process.

**3. Partition deterministically.** Shards are dealt round-robin across the
pool — the parent is worker zero — so every shard is processed exactly once
and the split is reproducible.

**4. Execute in parallel.** Each worker runs the same processor over its shard
subset; results return as structured output. `Promise.all` — no orchestrator,
no queue, no shared state, because each worker is a fully isolated copy.

**5. Destroy everything in `finally`.** Parent and children die on every path,
and cleanup failures are reported rather than swallowed — a leaked machine is
an operator-visible event. The verification of this guide includes a post-run
residue check against the live account: zero machines left behind is part of
the measured result, not a promise.

## Measured fork scaling — the headline artifact

The cost that matters in fan-out is the cost of the copies. Measured with
method — base-large, three iterations per fan-out, fresh parent each time,
the fork call itself timed, full transcript in
[`results/typescript/fork-latency.txt`](results/typescript/fork-latency.txt):

```
fork 1 copies: 850ms, 618ms, 860ms → median 850ms
fork 2 copies: 593ms, 640ms, 597ms → median 597ms  (299ms per copy)
fork 5 copies: 595ms, 620ms, 633ms → median 620ms  (124ms per copy)
fork 9 copies: 1213ms, 653ms, 799ms → median 799ms (89ms per copy)
```

Read the shape, not just the numbers: the capture cost is fixed — you pay it
for the first copy — and every copy after that is nearly free. **Forking nine
machines costs less than forking one did cold; the ninth machine costs 89
ms.** The alternative is provisioning nine independent machines and
distributing the dataset to each — installs, uploads, configuration drift —
measured in minutes, not milliseconds. This is why fan-out on copied machines
is a different category from fan-out on provisioned ones.

## Measured workload scaling

End-to-end sweep — 10 shards of fixed CPU work, the same total work at
increasing fan-out, on base-large. Full transcript in
[`results/typescript/scaling-sweep.txt`](results/typescript/scaling-sweep.txt):

```
workers | wall-clock | speedup | shards | lines
--------+------------+---------+--------+------
1       | 17.1s      | 1.00x   | 10     | 4000
2       | 9.6s       | 1.78x   | 10     | 4000
5       | 4.5s       | 3.80x   | 10     | 4000
10      | 2.8s       | 6.11x   | 10     | 4000
```

Immediately after the sweep: **zero residual runtimes** on the account —
verified, not assumed.

## Sizing the fan-out

The sweep's shape is the engineering guidance. Each worker's compute slice
shrinks as fan-out grows; the fixed preparation cost does not. At 10 workers
here, each machine processes exactly one shard (~1.6 s of single-threaded
work) and the wall-clock is 2.8 s — 60% parallel efficiency. Two levers move
the curve in your favor:

- **Heavier work per worker.** With minutes of compute per shard instead of
  seconds, the fixed cost disappears into the noise and speedup approaches
  the worker count. Size the fan-out so each worker's slice dwarfs the
  seconds-scale preparation cost.
- **Bigger templates.** `base-large` measurably outperformed `base-small` in
  this sweep's preparation phase; CPU-bound single-threaded shards themselves
  run at the same speed regardless of machine size, which is precisely why
  fan-out — not a bigger machine — is the scaling tool for them. Templates
  scale to 8 CPU / 16 GB (`base-xlarge`) for workloads whose per-worker
  compute is itself parallel. Set `GUIDE_TEMPLATE` to measure across sizes.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/parallel-agent-execution
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start)  # the full sweep: 1, 2, 5, 10 workers
(cd typescript && npm start -- --shards 10 --fanout 1,5,10 --rounds 2000000)
(cd typescript && npm test)  # injected fakes, no network

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py)

# go — same guide, same evidence
(cd go && go run .)
```

`--rounds` tunes the per-shard work quantum; `--fanout` accepts up to 100
workers per fork call. Fork is documented at up to 100 copies per call — this guide caps fan-out at 10; this
guide's sweep stays small so the numbers are reproducible in minutes.

Tests cover partition correctness, fork/connect wiring, the skip rule for
configurations with more workers than shards, and the cleanup-failure
reporting path.
