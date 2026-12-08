# ERP data entry at scale

AP teams key hundreds of vendor invoices into ERP consoles daily — five validated fields each, duplicate detection, posting discipline. The automation shape: the batch keyed through pixels, the console's real validation absorbing every mistake, the ledger proving every line exact — and throughput measured, because scale is the point.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd erp-data-entry-at-scale/typescript && npm install && npm start)

# Python
(cd erp-data-entry-at-scale/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd erp-data-entry-at-scale/go && go run .)
```

## What the run proves

- twelve vendor invoices entered through pixel interaction only — sixty field entries, twelve posts
- the console validates for real — required fields, positive numeric amounts, duplicate invoice numbers all reject
- every invoice exact in the ledger, and entry throughput measured — 2.5s/invoice over server-side act batches, one round trip per invoice

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 42.7s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
