# Three-language parity — measured live

All three implementations measured cold-vs-warm startup against the live
platform. The speedup varies with iteration count and timing noise — what is
identical across languages is the contract: cold boots cost the full install
ritual (~7s), warm restores answer in well under a second, and the snapshot
is deleted at the end.

| language   | iterations | cold median | warm median | speedup | exit |
|------------|------------|-------------|-------------|---------|------|
| Python     | 2          | 7.0s        | 0.5s        | 15.2x   | 0    |
| Go         | 2          | 6.9s        | 0.4s        | 17.0x   | 0    |
| TypeScript | 3          | 6.9s        | 0.2s        | 32.5x   | 0    |

Per-language transcripts: `python/run.txt` · `go/run.txt` · `typescript/run.txt`.
The TypeScript row is the original 3-iteration measurement; the Python and Go
rows are 2-iteration runs from the parity round — medians over small samples,
as the table honestly shows.
