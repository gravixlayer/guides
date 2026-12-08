# No-API platform data entry

Legacy desktop applications — insurance rating tools, ERP clients, claims adjudication consoles — hold the workflow hostage: no API, no export, the only way in is through the screen. RPA enters data by driving the GUI against fixed layouts, exactly as production RPA does against unchanging legacy apps. The platform carries the desktop; the agent clicks, types, submits — and the application's own persistence proves the work landed.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd no-api-platform-data-entry/typescript && npm install && npm start)

# Python
(cd no-api-platform-data-entry/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd no-api-platform-data-entry/go && go run .)
```

## What the run proves

- three claim records entered through pixel interaction ONLY — no exec-plane writes to application state
- the pixel plane is opt-in: `desktop.enable(runtimeId)` before driving the GUI
- anchors discovered, never assumed — the window manager controls placement; the application publishes widget anchors exactly as accessibility APIs do in production RPA
- the application's own database verifies every record exactly — pixels in, backend truth out

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT, 18.3s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
