# Cross-system case assembly

Evidence scattered across systems that never integrated, gathered through each system's own export affordance invoked by pixel clicks, assembled into one exact case file.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd cross-system-case-assembly/typescript && npm install && npm start)

# Python
(cd cross-system-case-assembly/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd cross-system-case-assembly/go && go run .)
```

## What the run proves

- the export does not exist before the pixel click causes it — the GUI drives the extraction, no exec-plane shortcuts
- entry and assembly happen through pixel interaction only
- backend verification is exact — one wrong character fails the run

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 15.8s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
