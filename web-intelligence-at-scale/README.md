# Web intelligence at scale

Revenue teams crawl the web to learn which companies run which stacks, what they ship, and when they change. Lightweight HTTP scrapers fail — modern sites materialize in JavaScript, and the meaningful signals are in the rendered page: script sources, generator tags, markup structure. The intelligence shape: batch a large domain list across parallel browsers, extract per-site fingerprints from the rendered DOM, correlate into a market map — verified exactly against fixture truth.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd web-intelligence-at-scale/typescript && npm install && npm start)

# Python
(cd web-intelligence-at-scale/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd web-intelligence-at-scale/go && go run .)
```

## What the run proves

- twelve synthetic sites crawled across four parallel browser lanes in one batch
- per-site stack fingerprints extracted from rendered markup — generator meta tags, script sources, structure
- market segmentation correlated and verified exactly against fixture truth, including honest multi-stack overlaps

## Verified results

Live-verified against the real API, 8 December 2026:

| language | result | wall-clock | sdk |
|---|---|---|---|
| TypeScript | exit 0, EXACT MATCH | 17.7s | gravixlayer 0.1.65 |
| Python | tracked — port in progress | — | — |
| Go | tracked — port in progress | — | — |

Full transcript: `results/typescript/run-transcript.txt`.
