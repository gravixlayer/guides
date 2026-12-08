# Autonomous CI repair

CI fails, and the fix is often small — an inverted boundary, a stale dependency pin, a renamed symbol — but the human cost is the context switch. The repair shape: clone the repo into a sandbox, run the suite, diagnose the failure from the output, apply the minimal correct fix, re-run until green — bounded iterations, honest convergence. The platform economics: the sandbox suspends while idle, so a repair fleet waiting for the next red build costs almost nothing.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd autonomous-ci-repair/typescript && npm install && npm start)

# Python
(cd autonomous-ci-repair/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd autonomous-ci-repair/go && go run .)
```

## What the run proves

- a repo with a genuinely failing test suite — red baseline observed before any fix
- diagnosis from test output, exactly one minimal fix applied, then green: all five tests pass
- the stale-bytecode lesson: rewriting source without invalidating caches means the fix never executes — reproduced and handled
- self-contained test runner — zero external dependencies

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, VERIFIED (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
