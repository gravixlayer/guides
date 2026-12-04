# Workflow automation code-steps

Sandboxed code steps inside a pipeline: each step is untrusted-shaped code running in its own machine, state threaded between steps as files. Isolation is the contract — untrusted code never shares a machine.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd workflow-code-steps/typescript && npm install && npm start)

# Python
(cd workflow-code-steps/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd workflow-code-steps/go && go run .)
```

## What the run proves

- 4-step pipeline: ingest → enrich → validate → publish, each isolated
- state threaded correctly: 3 orders published totaling $260, ORD-3 rejected
- honest math verified identical across all three languages

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
