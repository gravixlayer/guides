# Three-language parity — measured live

All three implementations executed against the live platform in one verification
round. The proof verdict is identical in every language — the same 61 evidence
lines, the same unbroken sequence, the same frozen guest clock (max gap 0.22s
against 15.5s of paused wall clock).

| language    | verdict     | evidence lines | max guest gap | paused wall | exit |
|-------------|-------------|----------------|---------------|-------------|------|
| Python      | PROOF HOLDS | 61             | 0.22s         | 15.5s       | 0    |
| Go          | PROOF HOLDS | 61             | 0.22s         | 15.5s       | 0    |
| TypeScript  | PROOF HOLDS | 61             | 0.22s         | 15.5s       | 0    |

Per-language transcripts: `python/run.txt` · `go/run.txt` · `typescript/run.txt` — one folder per language, per the results-layout contract.
The only variation is cosmetic (Go/Python boolean casing, the Go adapter
logging machine destruction) — the proof table reads the same in all three.
