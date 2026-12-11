# Parallel desktop operations

Prepare once, fork mid-workflow, finish in parallel — the primitive nobody else has.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd parallel-desktop-operations/typescript && npm install && npm start)

# Python
(cd parallel-desktop-operations/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd parallel-desktop-operations/go && go run .)
```

## What the run proves

- the machine is forked mid-workflow — every child inherits the running application and staged data, verified before any setup command runs
- zero re-launch, zero cold start: fork-to-ready 2.6s vs cold preparation 15.5s
- 9/9 orders entered through pixels across three parallel forks — no gaps, no duplicates, backend exact

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 110.4s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
