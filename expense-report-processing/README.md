# Expense report processing

Itemized reports through the portal, GL-validated, threshold-routed — the ledger exact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd expense-report-processing/typescript && npm install && npm start)

# Python
(cd expense-report-processing/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd expense-report-processing/go && go run .)
```

## What the run proves

- multi-line itemized entry through the browser — category dropdowns, amounts, memos per line
- the portal's validation is real — GL codes enforced, amounts positive, memos required
- routing exact: under $1,000 auto-approved, over goes to manager review — the one-cent-under boundary included
- the ledger matches truth exactly — totals computed by the portal, not the agent

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 10.5s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
