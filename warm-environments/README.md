# Per-customer warm environments

The Delty pattern: one warm machine per customer, pre-loaded and parked. Wake in milliseconds instead of cold-booting — and the customer's state is exactly where they left it.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd warm-environments/typescript && npm install && npm start)

# Python
(cd warm-environments/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd warm-environments/go && go run .)
```

## What the run proves

- cold-create vs warm-wake measured on the real API
- state survival proven: files written before pause are intact after resume
- wake latency ~120-190ms vs multi-second cold create

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
