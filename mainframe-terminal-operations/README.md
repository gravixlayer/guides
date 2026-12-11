# Mainframe terminal operations

The green screen is the only interface — keyboard-driven entry exactly like 3270 work, batch totals exact. Finance, insurance, retail, and travel still run on mainframe systems whose only interface is the terminal; an entire vendor industry exists because the demand is massive. Here: a 3270-style policy terminal — fixed fields, transaction codes, positional keyboard entry, Enter commits — driven exactly as a terminal operator would, with the batch total exact in the store.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd mainframe-terminal-operations/typescript && npm install && npm start)

# Python
(cd mainframe-terminal-operations/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd mainframe-terminal-operations/go && go run .)
```

## What the run proves

- transaction-driven navigation — `PENT` typed at the menu, Enter presents the entry screen; there is no other way in
- positional keyboard entry — characters land in fields by screen position, Tab advances, Enter commits
- the batch total is exact — 4/4 policies committed, $60,220.75 in premiums

## Verified results

Live-verified against the real API, 11 December 2026 — TypeScript exit 0, EXACT, 21.0s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
