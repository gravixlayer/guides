# Changelog

All notable changes to these guides are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); dates are UTC.

## [Unreleased]

### Added
- Go SDK plane complete for the entire real-world-usecase expansion estate:
  all 30 program guides (14 desktop, 11 browser, 5 sandbox) now carry Go
  implementations with unit tests, go vet clean, and live exit-0 verification
  against the real API — matching TypeScript and Python. The expansion estate
  is now tri-language end to end, with per-language verified-run transcripts
  under `results/<language>/` for every guide (Rule 12 parity complete).
- compliance-evidence-capture: Python implementation (previously missing —
  the directory contained TypeScript sources), live-verified EXACT.
- Go desktop ports use `//go:embed` for fixtures, eliminating the
  missing-fixture defect class at compile time.

### Fixed
- healthcare-ehr-operations Go port: writes the patient.json seed before app
  startup — the omission caused complete app failure (found by live probe).
- Desktop Go ports: anchors.json read now uses bounded polling (24 x 500ms)
  instead of a fixed sleep — fixes the app-startup race on cold machines.
- Removed dead code in desktop-application-testing and an import-retention
  hack in embedded-browser-agents (found in code review).
- Purged accidentally committed compiled binaries; .gitignore guards placed.


### Added
- Ten new real-world-usecase guides, each tri-language (TypeScript, Python,
  Go) with unit tests and live API verification: coding-agent-fleet,
  benchmark-sweeps, data-analysis-agent, rl-training-environments,
  portal-automation, vibe-coding-backend, workflow-code-steps,
  signed-in-sessions, warm-environments, legacy-desktop-automation.
  CI matrix expanded to 54 cells (18 guides x 3 languages).
- Tri-language parity complete: all eight guides now carry TypeScript,
  Python and Go implementations with unit tests, live verification and
  per-language evidence under `results/<language>/`.
- human-in-the-loop: Python and Go ports — the handoff proof holds in all
  three languages (live view serves a human-openable link, human mode
  hard-rejects agent input, handback restores agent control, the flow
  completes through the MFA wall). The Go port replicates the Python SDK's
  client-side `watch_url` composition, which the Go SDK does not perform.
- osworld-evaluation: Python and Go ports of the benchmark harness —
  infrastructure verification passes 3/3 probes in every language
  (noop=0, scripted=1, infeasible=1).
- download-then-process, parallel-agent-execution, ui-testing-ci: Python
  and Go ports verified live; cross-language scaling curves match within
  noise and the download artifacts are byte-identical across languages.
- CI matrix expanded to 24 cells (8 guides × 3 languages); every guide
  README carries tri-language reproduction blocks validated as shell.

### Fixed
- Guest filesystem contract: root-level paths (/bench, /data, /rollout,
  /state) are unwritable — all guides now use /workspace paths uniformly.
- Platform services occupy port 8080 in browser-small machines — fixtures
  moved to high ports (18080+).
- vibe-coding-backend: the app fixture used em-dashes inside byte-string
  literals, which is invalid Python — the server file never compiled.
- Readiness probing is uniform `sh -c` form: args-array passing of
  dash-prefixed curl flags behaves inconsistently across SDK languages.
- parallel-agent-execution: fork children are bound to the client before
  use — the Python SDK's `_parse_fork_response` never binds `_client`, so
  every child operation raised "Client not initialized".
- osworld-evaluation (python): `templates.list()` returns a
  `TemplateListResponse` dataclass, not an iterable — live verification
  caught the port iterating it; now uses the verified `.templates`
  attribute with faithful-shape tests.
- Coverage debt closed: ephemeral-ci 84.19% → 89.06% lines / 100%
  branches; osworld-evaluation 58.99% → 91.87% lines / 95.08% branches.
  Both refactors inject the external seams (runtime factory, subprocess
  exec, lane spawn, template listing) instead of hardwiring them, and the
  executable entrypoints are thin `cli.ts` shims so the libraries are
  fully unit-testable.

### Added
- OSWorld evaluation: first real benchmark run with `claude-haiku-4-5`
  (3 tasks) — scores, recordings and trajectories under
  `osworld-evaluation/results/osworld-runs/`.
- OSWorld verification recordings now ship at 6× playback speed
  (`recording.mp4`) with the untouched captures preserved as
  `recording-fullspeed.mp4` — the speedup is a `setpts` presentation
  transform, never an edit.

### Fixed
- OSWorld in-guest interpreter mismatch: the server unit now pins
  `PATH` through a shim directory so task tooling resolves to the system
  Python that owns `pyautogui` — matches upstream OSWorld image behavior.
- OSWorld template names are content-addressed (`osworld-<hash>`), so a
  fixed template can never be masked by stale reuse.
- Verification probe now clears both VS Code onboarding screens (Copilot
  sign-in nudge and theme picker) before driving the settings JSON.
- download-then-process: synchronization redesign — `navigate` for
  settlement plus poll-confirm on every step; 4/4 consecutive successful
  live runs at 7.4–7.9s end-to-end.
- OSWorld template suppresses VS Code first-run onboarding at the source:
  `osworld.Dockerfile` pre-seeds VS Code's application storage db
  (`state.vscdb` with `__$__isNewStorageMarker=false` and
  `welcomeOnboarding.state=true`) plus a `settings.json` covering the
  overlay's setting gate, the classic welcome page, walkthroughs,
  experiments, workspace trust and window restore — a seeded install
  reads as a returning session on upstream's own gates, so episodes see
  the editor directly.
- OSWorld SSH transport supervision: `SshTunnel` respawns its
  `ssh -N -L` process on mid-episode death (exponential backoff, stable
  reset, clean `close()`/re-`open()` semantics) — a gateway drop no
  longer fails every guest endpoint for the episode's remainder. Covered
  by `provider/test_tunnel.py` (stubbed `ssh`, no live runtime needed).

## [0.1.0] - 2026-12-02

### Added
- Initial public release: three live-verified guides —
  `osworld-evaluation` (C1), `ephemeral-ci` (S2),
  `download-then-process` (B5) — with TypeScript implementations,
  one-key reproduction, per-guide `CREDITS.md`, real run artifacts under
  each guide's `results/`, and the nightly verification workflow.
