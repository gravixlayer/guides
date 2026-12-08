# Continuous portal monitoring

Legacy portals — referral networks, carrier tracking boards, government systems — publish events only inside authenticated sessions and invalidate idle sessions aggressively. Operations teams keep browsers open all day, clicking periodically just to stay signed in. The monitoring shape: sign in once, then poll on a cadence shorter than the portal's idle expiry — every transition captured, zero re-logins, one continuous session for the whole watch.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd continuous-portal-monitoring/typescript && npm install && npm start)

# Python
(cd continuous-portal-monitoring/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd continuous-portal-monitoring/go && go run .)
```

## What the run proves

- the fixture portal really expires idle sessions — the control session that goes idle is dead at the end of the run
- the monitored session, polling at 6s cadence against a 20s idle expiry, never sees a 401 and never logs in again
- every shipment status transition captured in order — monitoring continuity, not just survival

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, VERIFIED continuous monitoring, SDK 0.1.65. Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
