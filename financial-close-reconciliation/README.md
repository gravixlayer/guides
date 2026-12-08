# Financial close & reconciliation

The close is still overwhelmingly manual — production surveys put 92% of close effort in manual work, most of it keying journal lines into the closing desktop and reconciling the result. The shape here: the agent keys a batch of adjusting entries through the accounting application's GUI — pixels only — while the application enforces real double-entry discipline; then the ledger itself is reconciled: total debits equal total credits, every line exact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd financial-close-reconciliation/typescript && npm install && npm start)

# Python
(cd financial-close-reconciliation/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd financial-close-reconciliation/go && go run .)
```

## What the run proves

- six adjusting journal lines entered through pixel interaction only
- the application enforces double-entry discipline for real — one-sided or both-sided lines reject
- the ledger reconciles exactly: debits equal credits to the cent, every line matching the close schedule

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 23.9s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
