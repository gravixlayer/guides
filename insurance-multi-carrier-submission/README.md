# Insurance multi-carrier submission

One application, three carriers, in parallel. A broker asking carriers for quotes faces a different portal, a different form structure, and a different login at every one — four to five hours of human time per application, which is why most applications only ever reach two or three carriers. The parallel shape: one worker machine per carrier, all submitting simultaneously, every quote back in the time the slowest single portal takes. The consequential action — binding coverage — parks behind a native approval until a broker resolves it.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd insurance-multi-carrier-submission/typescript && npm install && npm start)

# Python
(cd insurance-multi-carrier-submission/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd insurance-multi-carrier-submission/go && go run .)
```

## What the run proves

- the same application mapped into three structurally different carrier forms — different field names, different layouts, exactly like production portals
- deterministic quotes verified against fixture truth: meridian $54,432 · cascade $52,380 · heartland $60,500
- the best carrier picked by price — spread $8,120 across carriers on one risk
- binding blocked behind native approval: the machine parks inside `approvalRequest` until the broker resolves through the events stream
- exactly one policy bound, at the best-priced carrier — exact match required for exit 0

## Verified results

Live-verified against the real API, 8 December 2026:

| language | result | wall-clock | sdk |
|---|---|---|---|
| TypeScript | exit 0, EXACT MATCH | 12.7s | gravixlayer 0.1.65 |
| Python | tracked — port in progress | — | — |
| Go | tracked — port in progress | — | — |

Full transcript: `results/typescript/run-transcript.txt`.
