# Tracking — language ports and open items

Per the guides build rules, every guide ships complete implementations in all
three SDK languages. Status as of 1 December 2026 (owner-directed: TypeScript
is the primary implementation language for all guides — owner sign-off for
port timing recorded here, deadline: within one week of launch):

| Guide | TypeScript (primary) | Python | Go |
|---|---|---|---|
| osworld-evaluation | ✅ complete | ✅ complete (harness) | ⏳ tracked — issue #1 |
| ephemeral-ci | ✅ complete | ✅ complete | ⏳ tracked — issue #2 |
| download-then-process | ✅ complete | ⏳ tracked — issue #3 | ⏳ tracked — issue #4 |

## Open verification items (require a live API key in CI)

- [ ] First verified end-to-end run of all three guides; commit real artifacts
      to each `results/` directory (videos, summary.json, transcripts).
      **No output in any README is final until this lands.**
- [ ] Pin the exact upstream OSWorld commit sha in both harnesses after the
      first verified run (currently `main` at clone time; sha recorded into
      `results/upstream_commit.txt` on every run).
- [~] Browser `downloads`/`target` object form: signatures verified against the SDK
      type definitions and production usage; end-to-end behavior pending first live run.
- [x] `templates.list()` — harness handles both array and wrapped shapes defensively;
      strict-mode type-checked. End-to-end confirmation pending first live run.
- [ ] Verify upstream OSWorld in-guest recording (`recording.mp4`) works inside
      the runtime unchanged; if the guest recording server is absent from the
      template, capture via the platform display-recording APIs instead
      (proven pattern: recordStart → recordStop → recordVideo mp4 export).
- [x] npm `gravixlayer` version pin — resolved: `^0.1.57` (published), and all three
      TypeScript implementations type-check clean in strict mode against it (1 Dec 2026).
