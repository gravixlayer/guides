# Healthcare EHR operations

Medication orders into the legacy chart through the screen — the allergy-contraindication gate is real and exact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd healthcare-ehr-operations/typescript && npm install && npm start)

# Python
(cd healthcare-ehr-operations/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd healthcare-ehr-operations/go && go run .)
```

## What the run proves

- entry through pixel typing only — validation is real
- the allergy-contraindication gate is real: penicillin-family and sulfa orders refused, never charted
- the operator workflow is real — refused orders are cleared before the next, exactly as a clinician works
- both halves exact: safe orders in the chart, refusals in the safety log

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 23.3s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
