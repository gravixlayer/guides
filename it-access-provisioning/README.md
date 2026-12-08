# IT access provisioning

Identity platforms provision SCIM-integrated apps automatically — but the long tail of internal tools has no SCIM, no API, only an admin console. Offboarding becomes tickets and manual clicks, and it fails often enough that ex-employees keep live access. The provisioning shape: for each console, sign in as IT admin, deprovision the employee — then verify the only way that matters: the employee's own login must now be denied. "Absent from the user list" is not proof; denied access is.

## Run it — three languages, one key

`GRAVIXLAYER_API_KEY` is the only secret. Clone the repository, then pick a language:

```bash
# TypeScript
(cd it-access-provisioning/typescript && npm install && npm start)

# Python
(cd it-access-provisioning/python && pip install -r requirements.txt && python3 main.py)

# Go
(cd it-access-provisioning/go && go run .)
```

## What the run proves

- baseline established first: the employee's login genuinely worked in all three consoles
- parallel deprovisioning across three structurally different admin consoles — including one where correct end state is disabled, not deleted
- verification by denied access: the employee's own login rejected everywhere after offboarding

## Verified results

Live-verified against the real API, 8 December 2026 — TypeScript exit 0, VERIFIED, 21.7s (SDK 0.1.65). Python/Go ports tracked per owner-approved port timing.

Full transcript: `results/typescript/run-transcript.txt`.
