# Coding agents as a service

Products sell coding agents as a feature — a user hands off a task, the service spins up a sandbox, the agent implements, self-tests, and ships an artifact. At production scale this is a hundred concurrent agents per customer, each isolated, each resumable. The service shape: fan out concurrent tasks into per-task sandboxes, collect artifacts, verify every one exactly — the platform carries concurrency, isolation, and lifecycle; the service is thin.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd coding-agents-as-a-service/typescript && npm install && npm start)

# Python
(cd coding-agents-as-a-service/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd coding-agents-as-a-service/go && go run .)
```

## What the run proves

- three concurrent coding tasks, each in its own sandbox — fan-out is the platform's, the service is thin
- every artifact self-tested inside its sandbox before shipping — broken code never ships
- exact verification: correct artifact per task — cross-contamination would corrupt the match

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
