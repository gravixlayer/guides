# Legacy desktop-app automation (Linux)

The computer-use pillar: legacy desktop software — no API, no DOM — driven exactly the way a human drives it. The proof chain is physical: keystrokes injected through the display land in a terminal's stdin and come back verifiable in a file.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd legacy-desktop-automation/typescript && npm install && npm start)

# Python
(cd legacy-desktop-automation/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd legacy-desktop-automation/go && go run .)
```

## What the run proves

- input injection proven physically: typed string readable in the output file
- visual evidence: screenshots differ before/after interaction
- Linux today; Windows section lands when Windows images ship

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
