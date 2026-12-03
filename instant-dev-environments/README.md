# Instant dev environments from snapshots — cold-vs-warm measured

You finish this guide with a development environment — dependencies installed,
dev server running — captured as a warm snapshot, plus a measured comparison:
booting the environment cold versus restoring it warm. The measured run below
shows a 27.8x speedup at median, with every machine and the snapshot itself
cleaned up afterwards.

*Gravix Layer engineering · Repository: [`instant-dev-environments/`](https://github.com/gravixlayer/guides/tree/main/instant-dev-environments)*

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set instant-dev-environments && cd instant-dev-environments/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [How it works](#how-it-works) · [Measured cold vs warm](#measured-cold-vs-warm) · [What the measurement does and does not say](#what-the-measurement-does-and-does-not-say) · [Reproduction](#reproduction)

## The problem

Every developer session, CI job, and agent run starts with the same ritual:
install the dependencies, build the toolchain state, start the dev server,
wait. On a non-trivial project this is minutes — paid every single time, by
every person and every machine, for the identical end state. Caching helps
fragments of it (a package cache here, a build cache there) but the ritual
itself — the sequential bootstrapping of a running environment — remains.

The structural answer is to perform the ritual **once** and capture the result
as a machine state: not the files, the running machine — server process
mid-serve, memory intact.

## How it works

The implementation is a single TypeScript program, excerpts verbatim from
`typescript/main.ts`.

**Bake once.** A runtime is prepared cold — real dependency installation
(`pip install flask numpy`), server written, server launched, readiness
proven — then captured with a hot snapshot, memory included:

```typescript
await client.createSnapshot(baker.runtimeId, SNAP_NAME, { kind: "hot" });
```

**Cold measurement.** Fresh machine, the full ritual, timed from `create()` to
the server actually answering HTTP inside the guest. Readiness is *serving*,
not booting — the probe curls the server's route.

**Warm measurement.** `create({ snapshot })` — the restore brings back the
machine with the server already running in memory — timed on the same
create-to-serving clock:

```typescript
const sandbox = await client.create({ snapshot });
await awaitReady(sandbox);
```

**Cleanup.** Every runtime destroyed, with kill failures surfaced; the
snapshot itself deleted in a `finally` so the guide leaves nothing behind —
including across failed runs, which the test suite covers.

## Measured cold vs warm

Measured run — flask + numpy dependency install as the cold ritual, three
boots per path, full transcript in [`artifacts/cold-vs-warm.txt`](artifacts/cold-vs-warm.txt):

```
cold boots (3):  6.9s 6.9s 7.0s  → median 6.9s
warm boots (3):  0.5s 0.2s 0.2s  → median 0.2s
speedup at median: 27.8x
```

## What the measurement does and does not say

Honest reading, because the artifact is the curve's shape rather than its
headline:

- **Warm restore is sub-second** because there is nothing to do: no install,
  no launch, no startup — the server was frozen mid-serve. The 0.2 s is
  essentially machine-restore plus one probe round-trip.
- **The cold number here is deliberately modest.** flask + numpy is a real
  but small dependency chain, chosen so the guide reproduces in minutes.
  Real projects with heavier rituals — compiled extensions, asset builds,
  database migrations — push the cold number up while the warm number stays
  flat: the speedup grows with the weight of your ritual, because warm cost
  is independent of what the machine contains.
- **First warm boot is the outlier** (0.5 s vs 0.2 s steady-state) — cold
  snapshot storage warming. The median absorbs it honestly.

## Reproduction

```bash
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai
npm start                          # bake once, 3 cold + 3 warm, median table
npm start -- --iterations 5        # tighter distributions
npm test                           # lifecycle, cleanup-on-failure, rendering
```

The verifier destroys everything it creates — machines and the snapshot —
and reports cleanup failures rather than swallowing them.
