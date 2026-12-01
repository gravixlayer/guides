# Credits

Every external project referenced or used in this repository, per the standard
form: name — author/org — license — usage class (run | depend | study | interface).

## Benchmarks (usage: run — executed as-is, content never rebundled)

- [OSWorld](https://github.com/xlang-ai/OSWorld) by XLANG Lab — Apache-2.0 — usage: run.
  The `osworld-evaluation` guide executes OSWorld tasks against the benchmark's own
  scoring. Task content is never copied into this repository; users clone the
  benchmark upstream. The Gravix Layer provider in `osworld-evaluation/provider/`
  is original code authored by Gravix Layer.
- Yu et al., "OSWorld: Benchmarking Multimodal Agents for Open-Ended Tasks in Real
  Computer Environments" — paper cited in the guide.

## Runtime dependency (usage: depend)

- [gravixlayer](https://pypi.org/project/gravixlayer/) (Python),
  [gravixlayer](https://www.npmjs.com/package/gravixlayer) (TypeScript),
  [gravixlayer-go](https://github.com/gravixlayer/gravixlayer-go) (Go) — Gravix Layer SDKs — MIT.

No other third-party code is vendored, copied, or adapted in this repository.
All demo applications, datasets, and documentation are original works of Gravix Layer.
