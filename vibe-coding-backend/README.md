# Vibe-coding platform backend

The shape behind every vibe-coding product: each user's project is a machine. The agent scaffolds the app, the dev server runs inside, and snapshots keep the project warm — a returning user's dev server is back in milliseconds.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd vibe-coding-backend/typescript && npm install && npm start)

# Python
(cd vibe-coding-backend/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd vibe-coding-backend/go && go run .)
```

## What the run proves

- scaffold → dev server live → serving the app, all inside the machine
- warm resume: dev server survives pause/resume, no cold start
- end-to-end wall-clock measured

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
