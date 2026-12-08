# Desktop application testing

QA is being re-founded on intent — what used to take a human tester days compressed to minutes, tests written as intent and executed by agents that click through the real application like a user. The shape here: a calculator under test, five intent-driven cases — arithmetic, chaining, error behavior, clear semantics — executed purely through pixels as server-side act batches, every outcome verified in the application's own results log.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd desktop-application-testing/typescript && npm install && npm start)

# Python
(cd desktop-application-testing/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd desktop-application-testing/go && go run .)
```

## What the run proves

- five test cases executed through pixel interaction only — the agent drives the application exactly as a user would
- outcomes verified in the application backend: correct arithmetic, honest error behavior (divide-by-zero shows error, not a number), clear semantics
- the intent is the test, the pixels are the execution, the log is the verdict

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 17.0s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
