# Tracking — language ports and open items

Per the guides build rules, every guide ships complete implementations in all
three SDK languages. Status as of 2 December 2026 (owner-directed: TypeScript
is the primary implementation language for all guides — owner sign-off for
port timing recorded here, deadline: within one week of launch):

| Guide | TypeScript (primary) | Python | Go | Live-verified |
|---|---|---|---|---|
| osworld-evaluation | ✅ complete | ⏳ tracked — issue #5 | ⏳ tracked — issue #1 | ✅ 2 Dec — all probes pass |
| ephemeral-ci | ✅ complete | ✅ complete | ⏳ tracked — issue #2 | ✅ 1 Dec — artifacts committed |
| download-then-process | ✅ complete | ⏳ tracked — issue #3 | ⏳ tracked — issue #4 | ✅ 2 Dec — 4/4 live runs, artifacts committed |

## Verified live — evidence committed

- **ephemeral-ci**: demo suite 2 passed/3.8s; real repo (pallets/itsdangerous,
  pinned commit) 297 passed/10.4s; failing suite exit 5 propagated; malicious
  `--repo "--upload-pack=…"` rejected before runtime creation; 0 runtimes leaked.
- **download-then-process**: 4/4 consecutive successful runs, 7.4–7.9 s end to
  end including machine creation; stage-timed transcript, summary.json and raw
  CSVs committed under `download-then-process/results/`.
- **osworld-evaluation**: the exact one-key command (`npm start -- --verify`)
  passed end to end on 2 Dec — provider smoke all-pass (allocate 0.2 s,
  tunnel+server ready 4.1 s, revert 0.3 s), all three verification probes pass
  (noop 0.0, oracle 1.0 in 174.8 s, infeasible 1.0), exit 0, zero runtimes
  leaked. Per-probe `recording.mp4` and step screenshots committed under
  `osworld-evaluation/results/verify/`. The template-reuse path is proven:
  the second run rebuilt nothing.

## Open items

- [ ] Pin the exact upstream OSWorld commit sha in the harness (currently
      `main` at clone time; the sha is recorded into results on every run —
      pinning awaits a first full benchmark run with a model key).
- [ ] Full benchmark run with a model key (needs `OPENAI_API_KEY` or
      `ANTHROPIC_API_KEY`); infrastructure is verified without one.
- [x] VS Code first-run onboarding: suppressed at template level —
      `osworld.Dockerfile` pre-seeds VS Code's application-storage db
      (`__$__isNewStorageMarker = false`, `welcomeOnboarding.state =
      true`) plus a settings.json covering the setting gate and the rest
      of the modal class, so episodes see the editor directly. The
      probe's click-through steps stay as an inert fallback. Validation
      lands with the next template rebuild + re-probe.
- [x] The pre-fix `osworld` template was deleted 2 Dec after
      `osworld-96616b08` passed a full clean `--verify` run (template reuse
      path included). Only the content-addressed template remains.
- [x] Browser downloads API — verified live 2 Dec: entries carry the original
      `filename` while `path` is UUID-named storage; the implementation passes
      API-returned paths to the analyzer (no location guessing).
- [x] In-guest recording — verified live 2 Dec: upstream `recording.mp4`
      capture works unmodified inside the runtime.
- [x] `templates.list()` shape — verified live.
