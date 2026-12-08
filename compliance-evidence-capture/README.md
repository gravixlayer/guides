# Compliance evidence capture

SOC2 and ISO audits demand evidence — access-control listings, MFA enforcement, audit-log configuration — and even integrated compliance platforms admit the gap: non-integrated tools still force someone to log in and screenshot settings pages by hand, every audit cycle, hundreds of hours per year. The capture shape: sign in as the auditor, walk each evidence surface, extract control state as structured data, verify it exactly.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd compliance-evidence-capture/typescript && npm install && npm start)

# Python
(cd compliance-evidence-capture/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd compliance-evidence-capture/go && go run .)
```

## What the run proves

- three evidence surfaces captured: user access, security configuration, audit logging
- control states extracted as structured data — audit-usable, diffable across cycles
- exact verification including the finding that matters: one pending MFA enrollment

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH, 8.0s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
