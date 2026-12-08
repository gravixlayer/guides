# Deep research agents

The most-deployed agentic workload is research — iterative investigation that searches, reads, follows references, and deepens until the answer converges. It is compute-shaped, not browser-shaped: the corpus, extraction, and chain-of-evidence all live inside the sandbox, and the run is worthless unless the answer verifies against ground truth with the evidence chain intact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd deep-research-agents/typescript && npm install && npm start)

# Python
(cd deep-research-agents/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd deep-research-agents/go && go run .)
```

## What the run proves

- multi-hop research: no single document answers the question — the chain must traverse Meridian → Blueport → Harrow, then reach the compliance primer
- iterative deepening with reference following, cycle-safe, depth-bounded — all inside sandbox compute
- exact verification: temperature constraint, logging interval, revenue concentration — all three hops correct or the run fails

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, EXACT MATCH (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
