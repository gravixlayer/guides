# Loan origination processing

Intake documents into the LOS through the screen — real debt-to-income evaluation, pipeline exact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd loan-origination-processing/typescript && npm install && npm start)

# Python
(cd loan-origination-processing/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd loan-origination-processing/go && go run .)
```

## What the run proves

- entry through pixel typing only — validation is real
- the LOS computes real DTI and applies the 43% qualified-mortgage threshold
- the boundary case is exact: 43.0% is eligible, anything above refers

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 22.2s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
