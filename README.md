# Gravix Layer Guides

Runnable projects that show how to build agent infrastructure on Gravix Layer.
Every guide is a complete project you can clone and run — implementations,
tests, and verified results included. No snippets-in-a-blog-post.

```
git clone https://github.com/gravixlayer/guides.git && cd guides/<guide-dir>
export GRAVIXLAYER_API_KEY=...              # the only secret you need
cd typescript && npm install && npm start   # or: python/, go/
```

Get an API key at [app.gravixlayer.ai](https://app.gravixlayer.ai).

## The guides

| Guide | What it does | Minutes to run |
|---|---|---|
| [Ephemeral CI runners](ephemeral-ci/) | Runs each pull request's tests on a fresh cloud machine that is destroyed when the run finishes — untrusted PR code never touches your own runners | ~5 |
| [Browser testing automation](ui-testing-ci/) | Runs browser tests in CI on a real browser inside a disposable machine — with screenshot evidence when a check fails | ~5 |
| [Human-in-the-loop browser automation](human-in-the-loop/) | Hands a running browser automation to a human for logins, MFA, or approvals, then resumes — the platform blocks agent input while the human is in control | ~5 |
| [Browser file downloads](download-then-process/) | Signs into a web portal, downloads files, and processes them on the same machine — no download-to-your-laptop-then-upload-again step | ~5 |
| [Parallel agent execution](parallel-agent-execution/) | Forks one prepared machine into identical workers and runs batch jobs in parallel — includes a measured scaling curve | ~5 |
| [Pause and resume agents](pause-resume-agents/) | Pauses a running machine mid-task and resumes it later exactly where it stopped — memory and in-flight state intact | ~5 |
| [Instant dev environments](instant-dev-environments/) | Snapshots a ready-to-use dev environment and boots new copies in milliseconds instead of reinstalling everything — measured 32.5x faster than a cold boot | ~10 |
| [OSWorld evaluation](osworld-evaluation/) | Runs the OSWorld benchmark — 369 real desktop tasks — on cloud machines, no local KVM or Docker needed | ~15 setup + eval time |
| [Coding agent fleet](coding-agent-fleet/) | Forks one prepared machine into a fleet of isolated workers, one ticket each — measured 2.9–3.2x over sequential | ~5 |
| [Benchmark sweeps](benchmark-sweeps/) | Forks one machine into identical evaluation lanes so every model is measured against byte-identical environments — attribution proof included | ~5 |
| [Data analysis agent](data-analysis-agent/) | Analyzes millions of rows inside the machine and returns only computed results to the model — the data never enters the context window | ~5 |
| [RL training environments](rl-training-environments/) | Rolls out episodes across fork-identical machines and grades in an isolated machine no policy ever touched | ~5 |
| [Vibe coding backend](vibe-coding-backend/) | Keeps a dev server warm across sessions with pause/resume — the second session's server is healthy in milliseconds, not minutes | ~5 |
| [Workflow code steps](workflow-code-steps/) | Runs each step of a workflow in its own disposable machine, threading state through files — untrusted step code never shares a machine | ~5 |
| [Warm environments](warm-environments/) | Boots machines ahead of demand and keeps them warm with pause/resume — warm wake measured at 119–190ms | ~5 |
| [Portal automation](portal-automation/) | Automates multiple web portals in parallel, one browser per machine — confirmations collected without a local browser | ~5 |
| [Signed-in sessions](signed-in-sessions/) | Signs in once, then fans work out to isolated machines that inherit the session — no second login, no credentials in workers | ~5 |
| [Healthcare claims reconciliation](healthcare-claims-reconciliation/) | Signs into a payer portal once, exports the portable auth state, destroys the machine — a fresh machine reconciles claims and downloads EOBs with zero re-login | ~5 |
| [Insurance multi-carrier submission](insurance-multi-carrier-submission/) | Submits one application to three carrier portals in parallel — quotes compared, binding parked behind native approval until a broker resolves it | ~5 |
| [AI answer visibility monitoring](ai-answer-visibility-monitoring/) | Queries a JS-gated answer engine through a real browser — citations extracted, brand share-of-voice verified exactly | ~5 |
| [Web intelligence at scale](web-intelligence-at-scale/) | Crawls a batch of sites across parallel browser lanes — rendered-markup fingerprints correlated into exact market segmentation | ~5 |
| [Continuous portal monitoring](continuous-portal-monitoring/) | One signed-in session outlives the portal's idle expiry — every transition captured, zero re-logins, control-probe verified | ~5 |
| [Vendor invoice collection](vendor-invoice-collection/) | Month-end invoice hunt across supplier portals — PDFs downloaded, totals extracted, exact reconciliation | ~5 |
| [Embedded browser agents](embedded-browser-agents/) | Products embedding per-user agents — isolated machines, view-only live links, exact per-user isolation | ~5 |
| [Ad verification & brand safety](ad-verification-brand-safety/) | Real-browser ad verification — bot evasion reproduced, placements materialize only in a real browser, violations exact | ~5 |
| [Compliance evidence capture](compliance-evidence-capture/) | Audit evidence behind no API — control states captured as structured data, exact verification with findings | ~5 |
| [IT access provisioning](it-access-provisioning/) | Offboarding the non-SCIM long tail — parallel deprovisioning proven by denied logins, not list-absence | ~5 |
| [Deep research agents](deep-research-agents/) | Multi-hop investigation on sandbox compute — iterative deepening, verified evidence chain | ~5 |
| [Regulated data analysis](regulated-data-analysis/) | Per-client isolated sandboxes — exact decimal reconciliation, structural isolation proof | ~5 |
| [Pre-warmed customer environments](pre-warmed-customer-environments/) | Prepare once, resume warm — pause/resume lifecycle with byte-exact state and timing proof | ~5 |
| [Coding agents as a service](coding-agents-as-a-service/) | Concurrent per-task sandboxes — artifacts self-tested inside, exact verification | ~5 |
| [Autonomous CI repair](autonomous-ci-repair/) | Red build in, green out — diagnosis, minimal fix, cache invalidation lesson | ~5 |
| [No-API platform data entry](no-api-platform-data-entry/) | Pixel-driven desktop entry — anchors discovered, backend-verified exact | ~10 |
| [Financial close & reconciliation](financial-close-reconciliation/) | Double-entry journal keyed through pixels — debits equal credits to the cent | ~10 |
| [ERP data entry at scale](erp-data-entry-at-scale/) | Batch volume through validated entry — throughput measured, every line exact | ~10 |
| [Desktop application testing](desktop-application-testing/) | Intent-driven cases through pixels — backend verdicts exact | ~5 |
| [Safe computer-use operations](safe-computer-use-operations/) | Destructive-verb gates, simulate-first — backend proof of what survives | ~5 |
| [Cross-system case assembly](cross-system-case-assembly/) | Pixel-invoked exports from two never-integrated systems — one exact case file | ~5 |
| [Prior authorization processing](prior-authorization-processing/) | EHR export → payer console entry, real validation — auth exact in payer log | ~5 |
| [Cross-application office workflows](cross-application-office-workflows/) | Hours out of the tracker, invoices in the writer — totals exact | ~5 |
| [Tax preparation operations](tax-preparation-operations/) | Desktop tax software, real bracket computation — every return exact | ~5 |
| [Mainframe terminal operations](mainframe-terminal-operations/) | 3270 green screen — positional keyboard entry, batch total exact | ~5 |
| [Parallel desktop operations](parallel-desktop-operations/) | Prepare once, fork mid-workflow ×3 — 9/9 exact, fork 2.6s vs cold 15.5s | ~5 |
| [Loan origination processing](loan-origination-processing/) | LOS entry, real DTI underwriting — 43% boundary exact | ~5 |
| [Insurance claims adjudication](insurance-claims-adjudication/) | Examiner-side chain: deductible then cap — boundaries exact | ~5 |
| [Healthcare EHR operations](healthcare-ehr-operations/) | Medication orders — contraindication gate real, both halves exact | ~5 |
| [Expense report processing](expense-report-processing/) | Itemized browser entry, GL validation — threshold routing exact | ~5 |
| [Supply chain carrier tracking](supply-chain-carrier-tracking/) | Batch shipment lookups across carrier portals — statuses normalized into one vocabulary, exceptions escalated | ~5 |
| [Legacy desktop automation](legacy-desktop-automation/) | Drives a desktop application with real mouse and keyboard input — the proof chain runs end-to-end inside one machine | ~10 |

Each guide directory contains the guide itself (README), complete
implementations in **TypeScript, Python, and Go**, test suites in every
language, and a `results/` directory with the real output of verified runs
(a missing `results/` folder means verification for that language is in
flight — the implementation is complete but we do not publish numbers we
have not measured).

## What every guide guarantees

- **One key**: `GRAVIXLAYER_API_KEY` is the only secret. Everything else —
  templates, demo applications, datasets, snapshots — is provisioned by the
  code itself through the API.
- **Real outputs**: every number and transcript comes from an actual run
  against the live platform. Nothing is invented.
- **Production grade**: typed errors, teardown that never leaks resources,
  pinned dependencies, tests included. Example code gets copied into
  production; this is written like it.
- **100% technical**: no marketing. Measured numbers, with method.

## Verification

`.github/workflows/verify.yml` exercises every guide in a clean container —
unit tests with a coverage floor, plus the exact one-command run sequence
from the guide's README. A guide whose code does not produce its documented
outputs fails the build.

## License

MIT — see [LICENSE](LICENSE). External projects are credited in each
guide's own CREDITS file.
