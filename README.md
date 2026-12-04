# Gravix Layer Guides

Runnable projects that show how to build agent infrastructure on Gravix Layer.
Every guide is a complete project you can clone and run — implementations,
tests, and verified results included. No snippets-in-a-blog-post.

```
git clone https://github.com/gravixlayer/guides.git && cd guides/<guide-dir>
export GRAVIXLAYER_API_KEY=...              # the only secret you need
cd typescript && npm install && npm start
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

Each guide directory contains the guide itself (README), complete
implementations, tests, and a `results/` directory with the real output of
verified runs. Every guide has a complete TypeScript implementation; Python
and Go implementations are landing guide by guide — a language folder is
present only when it is complete and verified.

## What every guide guarantees

- **One key**: `GRAVIXLAYER_API_KEY` is the only secret. Everything else —
  templates, demo applications, datasets, snapshots — is provisioned by the
  code itself through the API.
- **Real outputs**: every number and transcript comes from an actual run
  against the live platform, re-verified nightly by CI. Nothing is invented.
- **Production grade**: typed errors, teardown that never leaks resources,
  pinned dependencies, tests included. Example code gets copied into
  production; this is written like it.
- **100% technical**: no marketing. Measured numbers, with method.

## Verification

`.github/workflows/verify.yml` runs every guide end-to-end in a clean
container nightly. A guide whose code does not produce its documented outputs
fails the build.

## License

MIT — see [LICENSE](LICENSE). External projects are credited in
[CREDITS.md](CREDITS.md) and in each guide's own CREDITS file.
