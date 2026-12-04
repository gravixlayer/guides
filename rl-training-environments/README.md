# RL training environments: rollout, grade, reward

Episodes roll out in fork-identical machines; grading runs in a separate machine no policy ever touches — reward hacking has no physical path. The seeded deterministic policy makes the whole pipeline verifiable on one key.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd rl-training-environments/typescript && npm install && npm start)

# Python
(cd rl-training-environments/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd rl-training-environments/go && go run .)
```

## What the run proves

- 8 parallel episodes across forked environments
- grader isolation proven architecturally
- rewards byte-identical across all three languages — cross-language determinism

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
