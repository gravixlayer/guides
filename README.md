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

### Browser automation

| Guide | What it does |
|---|---|
| [Human-in-the-loop browser automation](human-in-the-loop/) | Hands a running automation to a human for logins, MFA or approvals, then resumes |
| [Browser file downloads](download-then-process/) | Signs in, downloads files, processes them on the same machine — no laptop round-trip |
| [Portal automation](portal-automation/) | Automates multiple web portals in parallel, one browser per machine |
| [Signed-in sessions](signed-in-sessions/) | Signs in once, fans work out to isolated machines that inherit the session |
| [Healthcare claims reconciliation](healthcare-claims-reconciliation/) | Portable auth state across machines — claims reconciled with zero re-login |
| [Insurance multi-carrier submission](insurance-multi-carrier-submission/) | One application to three carrier portals in parallel — binding parked behind approval |
| [Vendor invoice collection](vendor-invoice-collection/) | Month-end invoice hunt across supplier portals — exact reconciliation |
| [Continuous portal monitoring](continuous-portal-monitoring/) | One session outlives idle expiry — every transition captured, zero re-logins |
| [Embedded browser agents](embedded-browser-agents/) | Per-user agents in isolated machines with view-only live links |
| [Ad verification & brand safety](ad-verification-brand-safety/) | Real-browser ad verification — bot evasion reproduced, violations exact |
| [Compliance evidence capture](compliance-evidence-capture/) | Audit evidence behind no API — control states captured as structured data |
| [IT access provisioning](it-access-provisioning/) | Offboarding the non-SCIM long tail — proven by denied logins, not list-absence |
| [Expense report processing](expense-report-processing/) | Itemized browser entry with GL validation — threshold routing exact |
| [Supply chain carrier tracking](supply-chain-carrier-tracking/) | Shipment lookups across carrier portals — statuses normalized to one vocabulary |
| [AI answer visibility monitoring](ai-answer-visibility-monitoring/) | Brand share-of-voice inside JS-gated answer engines, verified exactly |
| [Web intelligence at scale](web-intelligence-at-scale/) | Parallel rendered-web extraction correlated into exact market segmentation |

### Desktop operations

| Guide | What it does |
|---|---|
| [Legacy desktop automation](legacy-desktop-automation/) | Real mouse and keyboard input — proof chain end-to-end inside one machine |
| [No-API platform data entry](no-api-platform-data-entry/) | Pixel-driven entry with discovered anchors — backend-verified exact |
| [ERP data entry at scale](erp-data-entry-at-scale/) | Batch volume through validated entry — throughput measured, every line exact |
| [Financial close & reconciliation](financial-close-reconciliation/) | Double-entry journal keyed through pixels — debits equal credits to the cent |
| [Tax preparation operations](tax-preparation-operations/) | Desktop tax software with real bracket computation — every return exact |
| [Loan origination processing](loan-origination-processing/) | LOS entry with real DTI underwriting — the 43% boundary exact |
| [Insurance claims adjudication](insurance-claims-adjudication/) | Examiner-side chain: deductible then cap — boundaries exact |
| [Healthcare EHR operations](healthcare-ehr-operations/) | Medication orders through a real contraindication gate — both halves exact |
| [Mainframe terminal operations](mainframe-terminal-operations/) | 3270 green screen — positional keyboard entry, batch total exact |
| [Prior authorization processing](prior-authorization-processing/) | EHR export to payer console — authorization exact in the payer log |
| [Cross-system case assembly](cross-system-case-assembly/) | Pixel-invoked exports from two never-integrated systems — one exact case file |
| [Cross-application office workflows](cross-application-office-workflows/) | Hours out of the tracker, invoices in the writer — totals exact |
| [Safe computer-use operations](safe-computer-use-operations/) | Destructive-verb gates, simulate-first — backend proof of what survives |
| [Parallel desktop operations](parallel-desktop-operations/) | Prepare once, fork mid-workflow — 9/9 exact, fork 2.6s vs cold 15.5s |

### Coding agents & sandboxes

| Guide | What it does |
|---|---|
| [Coding agent fleet](coding-agent-fleet/) | One ticket per isolated machine, all in parallel — measured 2.9–3.2x over sequential |
| [Coding agents as a service](coding-agents-as-a-service/) | Concurrent per-task sandboxes — artifacts self-tested inside, exact verification |
| [Parallel agent execution](parallel-agent-execution/) | Forks one prepared machine into identical workers — measured scaling curve |
| [Deep research agents](deep-research-agents/) | Multi-hop investigation on sandbox compute — verified evidence chain |
| [Workflow code steps](workflow-code-steps/) | Each workflow step isolated in its own machine, state threaded through files |
| [Data analysis agent](data-analysis-agent/) | Millions of rows analyzed inside the machine — only results reach the model |
| [Regulated data analysis](regulated-data-analysis/) | Per-client isolated sandboxes — exact decimal reconciliation, isolation proof |
| [RL training environments](rl-training-environments/) | Rollouts across fork-identical machines, graded where no policy can reach |
| [Vibe coding backend](vibe-coding-backend/) | Prompt to running app to live preview — dev servers resume warm in ~200ms |

### CI, testing & evaluation

| Guide | What it does |
|---|---|
| [Ephemeral CI runners](ephemeral-ci/) | Fresh disposable machine per PR — untrusted code never touches your runners |
| [Browser testing automation](ui-testing-ci/) | Real-browser tests in a disposable machine — screenshot evidence on failure |
| [Autonomous CI repair](autonomous-ci-repair/) | Red build in, green out — diagnosis, minimal fix, cache invalidation lesson |
| [Desktop application testing](desktop-application-testing/) | Intent-driven cases through pixels — backend verdicts exact |
| [OSWorld evaluation](osworld-evaluation/) | 369 real desktop tasks on cloud machines — no local KVM or Docker needed |
| [Benchmark sweeps](benchmark-sweeps/) | Every scored attempt boots byte-identical — attribution proof included |

### Environments

| Guide | What it does |
|---|---|
| [Instant dev environments](instant-dev-environments/) | Boots new copies in milliseconds — measured 32.5x faster than cold boot |
| [Warm environments](warm-environments/) | Machines booted ahead of demand — warm wake measured at 119–190ms |
| [Pre-warmed customer environments](pre-warmed-customer-environments/) | Prepare once, resume warm — byte-exact state and timing proof |
| [Pause and resume agents](pause-resume-agents/) | Pause mid-task, resume exactly where it stopped — memory and state intact |

Each guide directory contains the guide itself (README), complete
implementations in **TypeScript, Python, and Go**, test suites in every
language, and a `results/` directory with the real output of verified runs.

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
