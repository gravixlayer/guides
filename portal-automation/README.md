# Portal automation: claims, carriers, EHR

Many legacy portals, each with its own sign-in and multi-page forms, worked in parallel — one machine per portal, no shared browser state. Files real claims through three carrier portals simultaneously and captures the confirmation number each issues.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd portal-automation/typescript && npm install && npm start)

# Python
(cd portal-automation/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd portal-automation/go && go run .)
```

## What the run proves

- 3 claims filed in the wall-clock time of one
- full sign-in → form → confirmation flow driven through real browser automation
- per-portal confirmation numbers captured as artifacts

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
