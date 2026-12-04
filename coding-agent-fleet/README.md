# Coding-agent fleet on real repos

A fleet of coding agents works independent tickets in parallel — each in its own isolated machine, each producing a reviewable diff. The sequential baseline and the parallel fleet are both measured, so the speedup is evidence, not assertion.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd coding-agent-fleet/typescript && npm install && npm start)

# Python
(cd coding-agent-fleet/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd coding-agent-fleet/go && go run .)
```

## What the run proves

- 3 tickets worked green by the fleet
- wall-clock speedup ~3x over the sequential baseline
- honest diffs computed from before/after file states — no fixture fakery

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
