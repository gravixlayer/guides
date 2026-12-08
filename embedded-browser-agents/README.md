# Embedded browser agents

Products embed browser agents as a feature — a user connects an account, and the product spins up a browser session on their behalf, streams the live view into the product UI, performs the work, and tears everything down. Every user is isolated: their own machine, their own browser, their own credentials — fleet-shaped, on-demand, ephemeral.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd embedded-browser-agents/typescript && npm install && npm start)

# Python
(cd embedded-browser-agents/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd embedded-browser-agents/go && go run .)
```

## What the run proves

- three concurrent end users, each on their own machine with their own browser
- a view-only live link minted per session through `runtime.view(role='watch')` — the embedding UX primitive
- per-user account data extracted with exact isolation: maya sees maya's plan, never owen's
- full teardown — live-view servers stopped, machines destroyed

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT isolation, live-view 3/3, 8.0s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
