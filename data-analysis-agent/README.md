# Data-analysis agent beyond the context window

The dataset never enters the model's context. Generation, reduction, and aggregation all run inside the machine; only small computed results come back. A context-bytes ledger enforces the contract.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd data-analysis-agent/typescript && npm install && npm start)

# Python
(cd data-analysis-agent/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd data-analysis-agent/go && go run .)
```

## What the run proves

- 2,000,000 rows (~94MB) generated and analyzed in-machine
- only computed aggregates reach the model — the ledger proves it
- total revenue, regional shares, and peak month computed exactly

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
