# When the file you need is behind a login, and the analysis needs a computer

You finish this guide with an agent that signs into a web portal, downloads the
files your business runs on, and processes them — inside one machine, end to
end. No export-then-import, no second system, no file ever crossing a network
you manage. The artifact you hold is the produced dataset itself.

*Gravix Layer engineering — December 2026 · Repository: `download-then-process/`*

**Contents** · [The problem](#the-problem) · [One machine, two planes](#one-machine-two-planes) · [The demo](#the-demo) · [Running it](#running-it) · [What comes out](#what-comes-out) · [Making it real](#making-it-real) · [Tradeoffs and limitations](#tradeoffs-and-limitations) · [Reproduction](#reproduction)

## The problem

A large fraction of business data does not have an API. Invoices, claims,
statements, shipping manifests — they live behind login forms in portals built
for humans, and the export is a file, not a webhook. The automation pattern this
forces is a relay race: one system drives a browser and downloads the file,
another system receives it, a third computes on it. Every handoff is glue code,
a credential in one more place, and a failure mode with a queue in front of it.

## One machine, two planes

A Gravix runtime is a computer with both a browser plane and a compute plane.
The browser downloads into the machine's own filesystem; the compute plane is
already there. The relay race collapses into one machine:

```mermaid
flowchart LR
    subgraph R[one runtime]
        B[browser<br>sign in → navigate → download] -->|file lands in /workspace| P[python<br>parse + aggregate]
        P --> A[summary.json]
    end
    R -->|artifacts| Y[your machine]
```

Nothing in this architecture is exotic, and that is the point — the
interesting part is what is *absent*: no file transfer layer, no object store
round-trip, no second credential store.

## The demo

Real portals cannot ship in a guide — credentials, terms of service, and other
people's infrastructure. So the guide builds its own: a self-contained vendor
portal (Python standard library, original code in `typescript/main.ts`) with a
login form, a reports page, and three CSV downloads generated on the fly — 120
synthetic invoices across three vendors. It runs inside the sandbox itself, so
the demo is reproducible by anyone, forever, with zero external dependencies.

The agent's loop is what production loops look like, at demo scale:

```typescript
await sandbox.browser.type(bid, css("#email"), "ops@example.com");
await sandbox.browser.click(bid, css("#signin"));
await sandbox.browser.navigate(bid, "http://127.0.0.1:8080/reports");
for (const n of [1, 2, 3]) {
  await sandbox.browser.click(bid, css(`a[href='/download/report-${n}.csv']`));
  await sandbox.browser.downloads(bid, { waitName: `report-${n}.csv`, timeoutMs: 15000 });
}
```

`downloads` with `waitName` blocks until the file has actually landed — no
sleep-and-hope. The program then finds the files wherever the browser dropped
them rather than assuming a path, because production portals and browser
versions change download behavior; asserting locations is how automations rot.

## Running it

```bash
export GRAVIXLAYER_API_KEY=...     # the only secret
cd download-then-process/typescript
npm install && npm start
```

The runtime is created, used, and destroyed in one run — teardown in a
`finally`, so failure paths never leak a priced machine.

## What comes out

Artifacts, committed to `results/` by the verification pipeline:

```
results/
├── summary.json      # invoices parsed, totals by status and vendor — the outcome
└── report-1..3.csv   # the raw downloads, pulled back for inspection
```

`summary.json` is the artifact that matters: it exists only because the browser
signed in, the files downloaded, and the compute parsed them — in one machine.
Inspect it before running anything; it is regenerated from a real run nightly.

## Making it real

The delta between this demo and production is configuration, not architecture:
a real portal URL; credentials injected through the secret-providers API rather
than typed literals (the browser `fill` accepts a `secretRef` so the credential
never enters the automation's own environment); a signed-in browser profile
exported once and reused so the agent never holds the password at all; and the
analysis stage swapped for yours — pandas, a PDF parser, a ledger writer. For
regulated work, wrap the run in the platform's recording APIs: every session
preserved as video evidence, which is why claims and insurance teams run this
exact pattern in production.

## Tradeoffs and limitations

Honest ones. Portals change their markup and automations rot; the fix is the
same as everywhere in testing — selectors scoped to stable attributes, and the
human-in-the-loop takeover APIs for the cases no automation should handle
blindly (MFA, captchas, judgment calls). Downloads of very large files are
bounded by the machine's disk; stream processing beats loading whole files.
And the browser plane automates a real browser — it is not a headless DOM
parser, which is the cost of fidelity and also the point.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/download-then-process/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

The synthetic portal and analyzer are original code written for this guide
(MIT). Language ports (Python, Go) are tracked in [../TRACKING.md](../TRACKING.md).
