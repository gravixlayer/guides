# Healthcare claims reconciliation

Sign in to a payer portal once — never again. The browser's portable auth state — cookies and origins — is exported as a durable artifact; every subsequent run, on any machine, imports it and lands authenticated with zero re-login. The machine that performed the sign-in is destroyed in the middle of the demo, proving the profile survives machine death. Claims are read, finalized claims' EOBs are downloaded as PDFs, and the reconciliation math is verified against fixture truth.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd healthcare-claims-reconciliation/typescript && npm install && npm start)

# Python
(cd healthcare-claims-reconciliation/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd healthcare-claims-reconciliation/go && go run .)
```

## What the run proves

- **one sign-in event, ever** — the reconciliation machine never touches the login form
- the auth state survives machine death — the sign-in machine is destroyed mid-run
- claims partitioned exactly: finalized (paid/denied) vs in-review deferred
- EOB PDFs captured through the downloads API — real bytes, not assertions
- honest math: paid total $1,648.49, denial CLM-1003 flagged — verified against fixture truth, exact match required for exit 0

## Verified results

Live-verified against the real API in all three languages, 8 December 2026 — exact match against fixture truth in each:

| language | result | wall-clock | sdk |
|---|---|---|---|
| TypeScript | exit 0, EXACT MATCH | 55.9s | gravixlayer 0.1.65 |
| Python | exit 0, EXACT MATCH | 69.5s | gravixlayer 0.1.131 |
| Go | exit 0, EXACT MATCH | 14.7s | gravixlayer-go 0.1.12 |

Full transcripts: `results/<language>/run-transcript.txt`.
