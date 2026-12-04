# Benchmark sweeps with fork-identical runs

Bake the harness once, fork it into identical lanes, and sweep the whole task suite in parallel. Attribution is proven by content hashes measured inside each guest — every lane runs a byte-identical environment.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd benchmark-sweeps/typescript && npm install && npm start)

# Python
(cd benchmark-sweeps/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd benchmark-sweeps/go && go run .)
```

## What the run proves

- 12 tasks scored in parallel lanes, fixed-skill solver measured correctly at 75%
- environment content hashes identical across lanes — attribution holds
- sweep wall-clock ~9-11x faster than the sequential estimate

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
