# Prior authorization processing

Clinical facts out of the EHR through its own pixel-invoked export, entered into the payer console through pixel typing as server-side act batches, real validation survived, the authorization exact in the payer's log.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd prior-authorization-processing/typescript && npm install && npm start)

# Python
(cd prior-authorization-processing/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd prior-authorization-processing/go && go run .)
```

## What the run proves

- the export does not exist before the pixel click causes it — the GUI drives the extraction, no exec-plane shortcuts
- entry and assembly happen through pixel interaction only
- backend verification is exact — one wrong character fails the run

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 18.1s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
