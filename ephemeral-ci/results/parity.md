# Three-language parity — measured live

All three implementations ran the self-contained demo suite against the live
platform in one verification round. Same machine lifecycle, same suite, same
exit-code contract in every language.

| language   | tests          | elapsed | test exit | machine destroyed | process exit |
|------------|----------------|---------|-----------|-------------------|--------------|
| Python     | 2 passed       | 3.6s    | 0         | yes               | 0            |
| Go         | 2 passed       | 3.5s    | 0         | yes               | 0            |
| TypeScript | 2 passed       | 3.6s    | 0         | yes               | 0            |

Per-language transcripts: `python/run.txt` · `go/run.txt` · `typescript/run.txt`.
