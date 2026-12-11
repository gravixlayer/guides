# Tax preparation operations

Client organizers in, computed returns out — through the screen, the only way in. The dominant tax platforms expose no write API: desktop software, keyboard and pixels, with the CPA review gate preserved by design. Here: three client organizers entered into desktop tax software through pixel typing, the software computes real progressive-bracket liability, and every computed return is exact against an independent second-opinion computation.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd tax-preparation-operations/typescript && npm install && npm start)

# Python
(cd tax-preparation-operations/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd tax-preparation-operations/go && go run .)
```

## What the run proves

- entry through pixel typing only — validation is real
- the software computes real progressive-bracket tax, not a lookup table
- every computed return exact — income, tax, and balance due or refund — verified against an independent reimplementation of the bracket logic

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 21.0s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
