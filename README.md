# Gravix Layer Guides

Working, forkable implementations of production agent-infrastructure patterns.
Every guide is a complete runnable project — not a blog post with snippets.

```
git clone https://github.com/gravixlayer/guides.git && cd guides/<guide-dir>
export GRAVIXLAYER_API_KEY=...        # the only secret you need
cd typescript && npm install && npm start   # primary implementation language
```

Get an API key at [app.gravixlayer.ai](https://app.gravixlayer.ai).

## The guides

| Guide | What you build | Minutes to run |
|---|---|---|
| [osworld-evaluation](osworld-evaluation/) | Run OSWorld — the standard computer-use benchmark, 369 real desktop tasks — inside cloud agent computers, with snapshot/revert per task and parallel execution, no local KVM or Docker | ~15 setup + eval time |
| [ephemeral-ci](ephemeral-ci/) | CI that runs every pull request's tests inside a fresh microVM that is destroyed afterwards — untrusted PR code never touches your runner | ~5 |
| [download-then-process](download-then-process/) | An agent that downloads files from a web portal and processes them in the same machine — zero file transfer, one platform | ~5 |
| [parallel-agent-execution](parallel-agent-execution/) | Prepare one runtime, fork it into identical workers, execute batch work in parallel — with a measured 1-to-8-worker scaling curve and zero machines left behind | ~5 |
| [pause-resume-agents](pause-resume-agents/) | Pause a running machine mid-computation and resume it memory-intact — proven with an unbroken in-memory sequence and a frozen guest clock | ~5 |
| [instant-dev-environments](instant-dev-environments/) | Boot a dev environment once, capture it warm, restore in milliseconds — measured cold-vs-warm comparison with a 32.5x median speedup | ~10 |
| [ui-testing-ci](ui-testing-ci/) | Real-browser end-to-end tests inside ephemeral runtimes — a verified red-then-green check run with screenshot evidence | ~5 |
| [human-in-the-loop](human-in-the-loop/) | Browser automation that hands control to a human for MFA/approvals through a live view — platform-enforced exclusion verified in both directions | ~5 |

Each guide directory contains its README (the guide proper), the runnable
implementation, tests, and a CREDITS file. TypeScript is the primary
implementation language today; Python and Go ports are dated, tracked items
in [TRACKING.md](TRACKING.md).

## The contract every guide keeps

- **One key**: `GRAVIXLAYER_API_KEY` is the only secret. Everything else — templates,
  demo applications, datasets, snapshots — is provisioned by the code itself,
  idempotently, through the API.
- **Real outputs**: every number and transcript in a guide is produced by the
  nightly CI verification run against the live platform — see each guide's
  `results/` directory. Nothing is invented.
- **Production grade**: typed errors, teardown that never leaks resources,
  pinned dependencies, tests included. Examples get copied into production;
  these are written like it.
- **100% technical**: no marketing. Measured numbers with method and date,
  honest limitations included.

## Verification

`.github/workflows/verify.yml` runs every guide end-to-end in a clean container
nightly and commits the results artifacts. A guide whose code does not produce
its documented outputs fails the build.

## License

MIT — see [LICENSE](LICENSE). External projects are credited in [CREDITS.md](CREDITS.md)
and in each guide's own CREDITS file.
