# Browser Automation for File Downloads

You finish this guide with an agent that signs into a web portal, downloads
the reports a business runs on, and turns them into a dataset — inside one
machine. There is no export-then-import step, no second system, and no file
crossing a network you manage. What you hold at the end is the dataset.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set download-then-process && cd download-then-process/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [One machine, two planes](#one-machine-two-planes) · [The demo portal](#the-demo-portal) · [The agent loop](#the-agent-loop) · [Synchronize on outcomes](#synchronize-on-outcomes) · [Measured runs](#measured-runs) · [Making it real](#making-it-real) · [Tradeoffs and limitations](#tradeoffs-and-limitations) · [Reproduction](#reproduction)

## The problem

A large share of business data has no API. Invoices, claims, statements and
manifests sit behind login forms built for people, and the export is a file,
not a webhook. Automating that usually becomes a relay: one system drives a
browser and downloads the file, a second receives it, a third computes on it.
Every handoff is glue code, one more place holding a credential, and one more
failure mode with a queue in front of it.

## One machine, two planes

A Gravix runtime has a browser and a compute environment on the same
filesystem. The browser downloads into the machine; the code that parses the
file is already there.

```mermaid
flowchart LR
    subgraph R["one runtime"]
        B["browser: sign in → reports → download"] -->|"files in /workspace"| P["python: parse + aggregate"]
        P --> S["summary.json"]
    end
    R -->|"artifacts"| Y["your machine"]
```

The interesting part is what is absent: no transfer layer, no object-store
round trip, and no second credential store.

## The demo portal

Real portals cannot ship in a guide: they need credentials, they have terms of
service, and they belong to other people. The guide therefore builds its own.
It is a vendor portal written against the Python standard library (embedded in
[`typescript/main.ts`](typescript/main.ts)), with a login form, a reports page,
and three CSV downloads generated from 120 seeded invoices across three
vendors. It runs inside the machine, so anyone can reproduce the demo with no
external dependency.

## The agent loop

Sign in the way a person does — fill the form, click the button — with every
step synchronized on the page's own state:

```typescript
const nav = await sandbox.browser.navigate(browserId, `${PORTAL_URL}/`);
if (!nav.settled) throw new Error(`portal navigation did not settle: ${JSON.stringify(nav)}`);
await waitFor(sandbox, browserId, "!!document.querySelector('#email')", true, 10_000, "login form render");
await sandbox.browser.fill(browserId, css("#email"), { text: "ops@example.com" });
await sandbox.browser.fill(browserId, css("#pw"), { text: "demo-password" });
await waitFor(sandbox, browserId, "document.querySelector('#pw').value", "demo-password", 5_000, "form fill");
await sandbox.browser.click(browserId, css("#signin"));
await waitFor(sandbox, browserId, "location.pathname", "/reports", 10_000, "sign-in navigation");
await waitFor(sandbox, browserId, "document.querySelectorAll('a.dl').length", REPORTS.length, 10_000, "reports page render");
```

Download each report and take its location from the API:

```typescript
await sandbox.browser.click(browserId, css(`a[href='/download/${name}']`));
const entries = await sandbox.browser.downloads(browserId, { waitName: name, timeoutMs: DOWNLOAD_TIMEOUT_MS });
const entry = entries.find((d) => d.filename === name && d.state === "completed");
if (!entry) throw new Error(`download ${name} did not complete: ${JSON.stringify(entries)}`);
return entry.path;
```

Two details matter here, and both were learned from real runs:

- **`waitName` blocks until the file has landed**, so there is no
  sleep-and-hope. The returned entry is checked for `completed`; an empty or
  partial result is an error, never a silent success.
- **The browser stores downloads under its own names** — a run's files lived at
  `/workspace/.gx-browser/b1/downloads/<uuid>`, not at `report-1.csv`. The
  program passes `entry.path` from the API straight to the analyzer instead of
  guessing a directory. Assuming locations is how automations rot.

The analysis then runs in the same machine, over exactly those paths:

```typescript
const analysis = await sandbox.runCmd("python3", { args: ["/workspace/analyze.py", ...paths] });
```

## Synchronize on outcomes

The first version of this guide signed in by pressing Enter in the password
field and checking the page once. It failed intermittently: the actions raced
the browser — `open` returns when the browser exists, not when the page has
settled — and a click dispatched into a still-loading browser can land
nowhere while still reporting `ok`. The failure looked like broken keyboard
input. It was not; it was missing synchronization.

The fix is the discipline this guide now demonstrates. `navigate` returns
once the page settles — use it rather than opening onto a URL. After every
action that changes the page, confirm the change by polling the page's own
state (`waitFor` in the implementation) instead of trusting one shot's
timing. Every check fails with the last observed value, so a stuck run says
exactly where it stuck. With this in place the guide passed three
consecutive live runs; the numbers below are theirs.

## Measured runs

Live measured runs, client in AWS `us-east-1` — elapsed is program
start to artifacts written, machine creation included:

| Run | Elapsed | Outcome |
|---|---:|---|
| 1 | 7.5 s | success |
| 2 | 7.4 s | success |
| 3 | 7.9 s | success |
| 4 | 7.7 s | success |

The full transcript of the fourth, stage-timed, is committed at
[`results/typescript/run-transcript.txt`](results/typescript/run-transcript.txt):

```
runtime 8cd00992-…: created (browser-small)
portal: serving on http://127.0.0.1:8080
browser: signed in, reports page reached
download: report-1.csv → /workspace/.gx-browser/b1/downloads/039f1897-… (1429 bytes)
download: report-2.csv → /workspace/.gx-browser/b1/downloads/9a4ea2c3-… (1401 bytes)
download: report-3.csv → /workspace/.gx-browser/b1/downloads/1c832f59-… (1461 bytes)
elapsed: 7.7s total — stage marks: {"create":0.1,"portal":1.5,"signin":6.7,"downloads":7.3,"artifacts":7.7}
runtime 8cd00992-…: destroyed
```

The stage marks decompose the cost. Machine creation is a tenth of a second;
the portal — a Python process plus a readiness probe — is up 1.4 s later.
The bulk is the browser: opening it, navigating, settling and signing in
takes about five seconds of the seven. The three downloads together take 0.6
s, and parsing them into the dataset another 0.4. Nothing here is waiting on
a transfer, because there is none.

The artifact it produced, [`results/typescript/summary.json`](results/typescript/summary.json):

| Measure | Value |
|---|---:|
| Invoices parsed | 120 |
| Total amount | 276,833.66 |
| Overdue / paid / pending | 45 / 42 / 33 |
| acme-supplies | 96,680.17 |
| globex | 92,407.95 |
| northwind | 87,745.54 |

The raw downloads are committed beside it ([`report-1.csv`](results/typescript/report-1.csv),
[`report-2.csv`](results/typescript/report-2.csv), [`report-3.csv`](results/typescript/report-3.csv)),
40 invoices each. Because the portal's data is seeded, every successful run
reproduces these numbers exactly.

## Making it real

The gap between this demo and production is configuration, not architecture:

- **The portal URL** becomes the real one.
- **Credentials** come from a secret provider through `fill`'s `secretRef`, so
  the password never enters the automation's own environment.
- **Signed-in state** is exported once as a browser profile and reused, so the
  agent does not hold the password at all.
- **The analysis stage** becomes yours: pandas, a PDF parser, a ledger writer.

## Operational guidance

- **Portals change their markup, and automations rot.** Scope selectors to
  stable attributes, and route MFA, captchas and judgment calls to a person
  with the platform's live-view and takeover APIs rather than automating them
  blindly.
- **Downloads are bounded by the machine's disk.** For large files, stream
  them through the analysis rather than loading them whole.
- **This is a real browser, not an HTML parser** — which is why
  JavaScript-heavy portals work at all, and why downloads arrive exactly as
  a user's would.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/download-then-process
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start)
(cd typescript && npm test)  # unit tests: embedded portal and analyzer, run locally

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py)

# go — same guide, same evidence
(cd go && go run .)
```

The portal and analyzer are original code written for this guide (MIT).
