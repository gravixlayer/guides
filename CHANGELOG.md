# Changelog

All notable changes to these guides are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); dates are UTC.

## [Unreleased]

### Added
- OSWorld evaluation: first real benchmark run with `claude-haiku-4-5`
  (3 tasks) — scores, recordings and trajectories under
  `osworld-evaluation/results/osworld-runs/`.
- OSWorld verification recordings now ship at 2× playback speed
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
