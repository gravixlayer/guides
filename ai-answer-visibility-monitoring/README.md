# AI answer visibility monitoring

Buyers increasingly ask AI engines which tools to use, and the answers cite sources — brands live or die by whether they are in those citations. The answers cannot be scraped with an HTTP client: they render client-side, engines serve degraded shells to non-browsers, and emulated environments are fingerprinted out. Monitoring requires a real browser asking real questions and reading what renders.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd ai-answer-visibility-monitoring/typescript && npm install && npm start)

# Python
(cd ai-answer-visibility-monitoring/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd ai-answer-visibility-monitoring/go && go run .)
```

## What the run proves

- the fixture engine is honestly JS-gated — the shell carries no answer data; content arrives only via JavaScript-triggered fetch
- a control probe with a plain HTTP client sees nothing — the production-documented emulation gap, reproduced
- a batch of queries through one browser, citations extracted per query, brand share-of-voice computed and verified exactly against the engine's own truth

## Verified results

Live-verified against the real API, 8 December 2026:

| language | result | wall-clock | sdk |
|---|---|---|---|
| TypeScript | exit 0, EXACT MATCH | 7.2s | gravixlayer 0.1.65 |
| Python | tracked — port in progress | — | — |
| Go | tracked — port in progress | — | — |

Full transcript: `results/typescript/run-transcript.txt`.
