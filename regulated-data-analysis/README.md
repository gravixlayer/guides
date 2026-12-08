# Regulated data analysis

Financial-services agents analyze client data under hard isolation requirements — every client session in its own machine, analysis code executing inside the sandbox, data never sharing a machine with another client, thousands of concurrent isolated sessions at peak. The regulated shape: per-client isolated sandboxes running in parallel, each producing exactly verifiable analytics, with cross-client isolation structural rather than promised.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd regulated-data-analysis/typescript && npm install && npm start)

# Python
(cd regulated-data-analysis/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd regulated-data-analysis/go && go run .)
```

## What the run proves

- two client ledgers analyzed concurrently in separate machines
- exact decimal arithmetic — money never floats
- isolation proven structurally: distinct exact totals mean cross-contamination would corrupt the match

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
