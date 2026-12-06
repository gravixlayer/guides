# Data-analysis agent beyond the context window

The dataset never enters the model's context. Generation, reduction, and aggregation all run inside machines; only small computed results come back. The dataset is generated **once** and then **forked** into parallel analysis lanes — each lane computes a different dimensional breakdown against a byte-identical copy, proven by sha256 attestation. A context-bytes ledger enforces the contract.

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

- 2,000,000 rows (~94MB) generated once inside one machine — never transferred
- **forked analysis lanes**: region / month / region+month breakdowns computed in parallel on byte-identical dataset copies — containers cannot clone filesystem state like this
- dataset sha256 attested IDENTICAL across all lanes — attribution by construction
- only computed aggregates reach the model — the ledger proves the compression ratio
- honest math verified identical across all three languages

## Verified results

Live-verified against the real API — see `results/<language>/run-transcript.txt` for the captured evidence.
