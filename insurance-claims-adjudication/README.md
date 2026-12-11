# Insurance claims adjudication

Examiner-side platform work — coverage, deductibles, caps — every decision exact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd insurance-claims-adjudication/typescript && npm install && npm start)

# Python
(cd insurance-claims-adjudication/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd insurance-claims-adjudication/go && go run .)
```

## What the run proves

- entry through pixel typing only — validation is real
- the adjudication chain is real: deductible first, coverage cap second
- boundaries exact: loss at exactly the deductible denies; cap overflow pays partial at the limit

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 23.6s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
