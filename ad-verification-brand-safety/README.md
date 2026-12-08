# Ad verification & brand safety

Advertisers lose billions to fraud and brand-safety violations, and verification cannot be done with HTTP clients — publishers and bad actors serve clean sanitized pages to anything that looks like a bot, while real browsers get the actual ad content, including violations. Emulated environments are fingerprinted out. Verification requires real browsers rendering real pages and reading what materializes.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd ad-verification-brand-safety/typescript && npm install && npm start)

# Python
(cd ad-verification-brand-safety/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd ad-verification-brand-safety/go && go run .)
```

## What the run proves

- control: a plain HTTP client is served the clean shell — the production-documented evasion, reproduced
- a real browser sees the actual ads materialize via JavaScript
- brand-safety analysis verified exactly: the brand in 2 placements, exactly 1 violation at ad-3

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH, 5.6s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
