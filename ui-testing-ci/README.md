# Browser Testing Automation

You finish this guide with a pull-request check that walks a checkout flow in
a real browser inside an ephemeral runtime — and the exact evidence reviewers
see: a failing check with screenshot proof, then the same check green after
the fix, both produced in one measured run.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set ui-testing-ci && cd ui-testing-ci/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [How it works](#how-it-works) · [The measured red-green run](#the-measured-red-green-run) · [Reproduction](#reproduction)

## The problem

End-to-end tests are the highest-signal check a pull request gets and the
hardest to run honestly in CI. They need a real browser, a real serving
application, and isolation strong enough that one PR's run can't poison the
next. The conventional answers layer up fragility: shared runners with
browser version drift, Docker-in-Docker sidecars, screenshots uploaded as
afterthoughts, and suites that go flaky because the environment, not the
code, changed underneath them.

The structural answer: the entire stage — application, browser, test driver —
inside one machine created for the run and destroyed after it.

## How it works

The implementation is a single TypeScript program, excerpts verbatim from
`typescript/main.ts`. The demo application is original to this repository — a
checkout flow with one deliberate defect, served in two builds: the pull
request build (email validation missing) and the fixed build.

**Serve the PR build inside the runtime.** The application and its browser
share one machine — no network hop, no sidecar:

```typescript
await serveApp(sandbox, "buggy");
const b = await client.browser.open(sandbox.runtimeId, { headless: true });
```

**Walk the flow element-first.** The suite fills the form and clicks the
button through the browser plane's accessibility targeting — the same
primitives an agent uses — then reads the outcome straight out of the DOM:

```typescript
await browser.fill(runtimeId, browserId, { by: "css", value: "#email" }, { text: "not-an-email" });
await browser.click(runtimeId, browserId, { by: "css", value: "#place-order" }, {});
const text = await browser.evaluate(runtimeId, browserId,
  "document.getElementById('result').textContent", { awaitPromise: true });
```

**Assert and capture evidence at the same moment.** The screenshot is taken
at the assertion — the failing or passing state exactly as rendered — and
written to `artifacts/`.

**Re-serve the fixed build, run the identical suite.** The process is
replaced by pidfile — deterministic lifecycle, no pattern-matching — and the
same five steps run again. The program exits non-zero unless the first run
fails and the second passes: the red-green shape is machine-checked, not
narrated.

## The measured red-green run

Measured end-to-end on the live platform, transcript in
[`results/typescript/red-green-run.txt`](results/typescript/red-green-run.txt):

```
check run 1/2 — pull request build (contains the defect)…
  ✓ navigate to /
  ✓ fill #email with an invalid address
  ✓ fill #card with a test number
  ✓ click #place-order
  ✗ assert the order is rejected — result text: Order confirmed: {"email":"not-an-email",…
check result: FAIL

check run 2/2 — after the fix lands…
  ✓ …same four steps…
  ✓ assert the order is rejected — result text: Rejected: email required
check result: PASS

summary: PR build FAIL → fixed build PASS
```

The evidence images — captured at the assertion instant in each run — are
committed alongside: [`results/typescript/check-fail.png`](results/typescript/check-fail.png)
shows the wrongly-confirmed order; [`results/typescript/check-pass.png`](results/typescript/check-pass.png)
shows the correct rejection. This is the shape reviewers act on: the red
check proves the suite detects the defect, the green check proves the fix
resolves it — a suite that only ever passes proves nothing.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/ui-testing-ci
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start)  # both check runs plus screenshot evidence
(cd typescript && npm test)  # suite logic, lifecycle, cleanup

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py)

# go — same guide, same evidence
(cd go && go run .)
```

Everything is destroyed afterwards, with cleanup failures surfaced rather
than swallowed. Wiring into GitHub Actions follows the same shape as the
ephemeral-ci guide in this repository — the check runs inside the machine,
the workflow reads the exit code.
