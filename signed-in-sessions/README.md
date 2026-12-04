# Signed-in persistent sessions

Authenticate once, fan out everywhere: one real sign-in captures the session token, and parallel workers inject it to reach authenticated state with zero additional logins. Session tokens are the portable artifact.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd signed-in-sessions/typescript && npm install && npm start)

# Python
(cd signed-in-sessions/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd signed-in-sessions/go && go run .)
```

## What the run proves

- sign-in events: exactly 1
- 3 parallel workers authenticated via token injection — none touches the login form
- token never appears in full in output — truncated by construction

## Verified results

Live-verified against the real API in all three languages — see `results/<language>/run-transcript.txt` for the captured evidence.
