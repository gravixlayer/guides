# Supply chain carrier tracking

A shipper's freight moves on regional carriers that publish status in portals, not APIs. Every morning someone opens thirty tabs and keys in tracking numbers — and each carrier speaks its own vocabulary. "IN TRANSIT - LINEHAUL", "Picked up — en route", and "At destination terminal" describe the same reality, while exceptions hide in the noise until a customer calls. The tracking shape: batch the open shipments through each carrier's portal, normalize every status into one vocabulary, escalate only the exceptions.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd supply-chain-carrier-tracking/typescript && npm install && npm start)

# Python
(cd supply-chain-carrier-tracking/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd supply-chain-carrier-tracking/go && go run .)
```

## What the run proves

- six shipments across three carriers, each with different form fields and status vocabularies
- every raw status normalized into the canonical vocabulary — the normalization table is explicit and tested
- exactly the exception shipments escalated for human attention
- distinct from continuous portal monitoring: iterative batch sweep, not a persistent watch

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH, 17.8s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
