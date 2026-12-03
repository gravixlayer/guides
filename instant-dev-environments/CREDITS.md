# Credits

Built on public, stable surface only: `runtime.create` (including
`create({ snapshot })`), `snapshots.create` with `kind: "hot"`,
`snapshots.delete`, `runtime.runCmd`, `runtime.file`, `runtime.kill` — the
documented primitives of the Gravix Layer TypeScript SDK (`gravixlayer` on
npm, Apache-2.0). The demo server uses Flask and NumPy (BSD-licensed,
installed at runtime by the guide itself, never rebundled).
