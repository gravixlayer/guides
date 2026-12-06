# Workflow automation code-steps

Sandboxed pipeline steps with fork-mid-pipeline parallelism: the linear head (ingest, enrich) runs in one machine; that machine is then **forked** — parallel branches (validate+publish, audit) inherit `/workspace/state` byte-identically, filesystem and all, with zero state round-trips through the harness. A sha256 attestation proves the inheritance. Isolation is the contract — untrusted-shaped code never shares a machine.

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

- linear head: ingest → enrich in one machine, state threaded as files
- **fork mid-pipeline**: the machine itself is cloned with its state — containers cannot do this
- parallel branches: validate+publish ∥ audit, each computing against byte-identical inherited state
- sha256 of the inherited state attested identical across branches — attribution by construction
- correct join: 3 orders published totaling $260, ORD-3 rejected; audit branch finds widget at 74% of revenue — in parallel, from the same forked state
- honest math verified identical across all three languages

## Verified results

Live-verified against the real API — see `results/<language>/run-transcript.txt` for the captured evidence.
