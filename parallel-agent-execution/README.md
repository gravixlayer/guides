# Parallel agent execution: one prepared machine, forked into a fleet

You finish this guide with a workload that is prepared once — dataset,
processor, dependencies — inside a single runtime, then forked into identical
workers that execute in parallel, with a measured scaling curve as the output
artifact. The measured run below processed 10 shards over 1, 2, 5, and 10 workers
in one sweep, with zero machines left behind.

*Gravix Layer engineering · Repository: [`parallel-agent-execution/`](https://github.com/gravixlayer/guides/tree/main/parallel-agent-execution)*

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set parallel-agent-execution && cd parallel-agent-execution/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [How it works](#how-it-works) · [Measured scaling](#measured-scaling) · [Reading the curve honestly](#reading-the-curve-honestly) · [Destruction is part of the contract](#destruction-is-part-of-the-contract) · [Reproduction](#reproduction)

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

**5. Destroy everything in `finally`.** Parent and children die on every path —
see below, because this is where the interesting failure was.

## Measured scaling

Measured run — 10 shards, fixed CPU work per shard (hash-chaining, identical
input for every configuration), sweeping the same total work over increasing
fan-out. Full transcript in [`artifacts/scaling-sweep.txt`](artifacts/scaling-sweep.txt):

```
workers | wall-clock | speedup | shards | lines
--------|-----------|---------|--------|------
1       | 17.1s     | 1.00x   | 10 | 4000
2       | 10.0s     | 1.71x   | 10 | 4000
5       | 5.0s      | 3.39x   | 10 | 4000
10      | 4.4s      | 3.92x   | 10 | 4000
```

Immediately after the sweep: **zero residual runtimes** on the account —
verified, not assumed.

## Reading the curve honestly

Speedup is real but sublinear, and the reason is the educational content of
this guide. Each configuration carries fixed cost that does not parallelize:
creating the parent, writing the dataset, forking, connecting — measured here
at roughly 1–2 seconds. The compute itself scales near-linearly: at 8 workers
each processes exactly one shard (~1.6 s of CPU) and the wall-clock is
~2 seconds of fixed cost plus one shard's compute.

Two consequences worth internalizing:

- **Fan-out pays when per-worker work exceeds the fixed cost.** At seconds of
  work per worker the overhead is noise; at milliseconds it is the whole
  measurement — an early calibration run of this very guide, with too-small a
  work quantum, showed high fan-out *slower* than fan-out 1. That is physics, not
  a platform defect, and it is why this guide ships a tunable `--rounds`
  parameter rather than hiding the effect.
- **The fork itself is cheap.** Nine copies cost on the order of a second,
  because the copy is the machine image — not a re-install, re-download, or
  re-build. Compare honestly with the alternative: provisioning 8 independent
  workers and distributing the dataset to each.

## Destruction is part of the contract

A parallel system that leaks machines fails at scale in the worst way — slowly
and expensively. The implementation destroys parent and children in a
`finally` block, and — after a live run of this guide actually leaked one
worker through a swallowed kill failure — destruction failures are now
reported, never silenced:

```typescript
const outcomes = await Promise.allSettled(targets.map((t) => t.kill()));
outcomes.forEach((o, i) => {
  if (o.status === "rejected")
    console.error(`cleanup failure: ${targets[i].runtimeId}: ...`);
});
```

A leaked machine is an operator-visible event. The leak was caught precisely
because this guide's verification includes a post-run residue check against
the live account — the same check you can run yourself.

## Reproduction

```bash
export GRAVIXLAYER_API_KEY=...   # the only secret — get one at app.gravixlayer.ai
npm start                        # the full sweep: 1, 2, 5, 10 workers
npm start -- --shards 10 --fanout 1,5,10 --rounds 2000000
npm test                         # 10 tests, injected fakes, no network
```

`--rounds` tunes the per-shard work quantum; `--fanout` accepts up to 100
workers per fork call. Fork is documented at up to 100 copies per call — this guide caps fan-out at 10; this
guide's sweep stays small so the numbers are reproducible in minutes.

Tests cover partition correctness, fork/connect wiring, the skip rule for
configurations with more workers than shards, and the cleanup-failure
reporting path.
