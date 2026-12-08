# Safe computer-use operations

Destructive work gated by policy, proven by what survives. Production agents acting on real desktops need simulate-first discipline and destructive-verb gates — the difference between automation and an incident. The shape here: a records-management application, a purge-expired-records task, a policy gate that refuses protected records before any pixel moves, a simulation rendered and verified before execution, and the backend store as the exact verdict.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd safe-computer-use-operations/typescript && npm install && npm start)

# Python
(cd safe-computer-use-operations/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd safe-computer-use-operations/go && go run .)
```

## What the run proves

- the destructive-verb gate computes the plan before any pixel moves — protected records are refused by the gate, not by careful aim
- the simulation renders before execution — simulate-first is real, not a logging afterthought
- only approved deletions execute, in one server-side act batch
- the backend store is the exact verdict — expired purged, protected and active survive; a wrong click anywhere corrupts the match

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 14.3s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
