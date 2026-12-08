# Pre-warmed customer environments

Products that give every customer a coding or analysis environment face the cold-start problem — dependency installs, index builds, workspace preparation can take minutes, but customers expect the environment to be there when they return. The warm shape: prepare the environment once, pause it; when the customer comes back, resume and everything is exactly where it was, in milliseconds.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd pre-warmed-customer-environments/typescript && npm install && npm start)

# Python
(cd pre-warmed-customer-environments/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd pre-warmed-customer-environments/go && go run .)
```

## What the run proves

- real preparation work: hash-chained workspace index (3M rounds), dependency manifest, application files — no sleeps
- genuine platform lifecycle: the machine is suspended between pause and resume
- byte-exact warm state after resume: same index hash, same manifest — nothing recomputed, nothing lost
- the timing proof: resume-to-ready a fraction of cold preparation

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, VERIFIED: cold 2.5s vs resume 457ms, byte-exact state (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
