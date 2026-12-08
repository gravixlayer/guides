# Vendor invoice collection

Suppliers notify "your invoice is ready" — behind each one a login, an expired password, a PDF three clicks deep, across dozens of portals. Accounts payable loses days every month-end. The collection shape: for each vendor, sign in, walk the billing history, download every open invoice PDF, extract totals — exact verification against what the vendors actually published.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd vendor-invoice-collection/typescript && npm install && npm start)

# Python
(cd vendor-invoice-collection/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd vendor-invoice-collection/go && go run .)
```

## What the run proves

- three vendor portals, each with its own credentials and navigation structure
- every invoice collected as a real PDF download — bytes on disk, not just links
- totals extracted from PDF text content and reconciled exactly: 6 invoices, $2,243.04

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH, 16.6s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
