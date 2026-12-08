# Cross-application office workflows

Hours out of the tracker, invoices into the writer — the glue work that eats office teams alive, done exactly. The production shape: billable hours live in one desktop application, invoicing in another, and every month someone exports, re-keys, calculates, and double-checks. Here: the tracker's own CSV export invoked through pixels, every row re-entered into the invoice writer as server-side act batches, amounts computed by the receiving system, totals exact in its log.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd cross-application-office-workflows/typescript && npm install && npm start)

# Python
(cd cross-application-office-workflows/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd cross-application-office-workflows/go && go run .)
```

## What the run proves

- the CSV export does not exist before the pixel click causes it — the GUI drives the extraction
- three invoices entered through pixel typing only, validation is real
- amounts exact: hours × rate per row — 2250 + 1200 + 1125 = $4,575.00 in the writer's own log

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 21.9s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
