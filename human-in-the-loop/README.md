# Human-in-the-Loop Browser Automation

You finish this guide with an automation that drives a sign-in flow to its
MFA wall, transfers control to a human through a live view — with agent input
hard-rejected by the platform while the human holds it — and resumes after
handback, every mechanic machine-verified against the live platform.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/gravixlayer/guides.git
cd guides && git sparse-checkout set human-in-the-loop && cd human-in-the-loop/typescript
export GRAVIXLAYER_API_KEY=...
npm install && npm start
```

**Contents** · [The problem](#the-problem) · [How it works](#how-it-works) · [The verified handoff proof](#the-verified-handoff-proof) · [Running it with yourself in the loop](#running-it-with-yourself-in-the-loop) · [Reproduction](#reproduction)

## The problem

Real portal automation always hits a wall that belongs to a human: an MFA
prompt, a captcha, a judgment call about which invoice is the duplicate.
Automations break on these walls in one of two bad ways — they fail the whole
run and someone re-does everything by hand, or they "solve" the wall by
automation that shouldn't exist (code-sharing, captcha farms). The correct
shape is a control transfer: the agent drives everything mechanical, the
human does the thirty seconds of judgment, the agent resumes — without the
run dying, the session resetting, or the two sides fighting over the same
pointer.

The hard part is enforcement. A handoff where the agent *can* still type is
not a handoff — it is two drivers on one wheel.

## How it works

The implementation is a single TypeScript program, excerpts verbatim from
`typescript/main.ts`. The demo portal is original — a sign-in flow with an
MFA wall — served inside the same runtime as the browser.

**The agent drives the mechanical part.** Sign-in, up to the exact point
where judgment is required:

```typescript
await driveToMfaWall(client.browser, sandbox.runtimeId, browserId);
// title now reads "Verification required" — the MFA wall
```

**Mint the human's window.** One call returns a ready-to-open live-view link
— token-gated, role-scoped, minted fresh each time:

```typescript
const view = await client.browser.view(sandbox.runtimeId, browserId, { role: "control" });
// view.watchUrl — the human opens this in any browser
```

The guide then proves the link *serves* — fetched from the harness machine,
exactly where a human's browser would be — before any handoff is claimed.

**Transfer control with enforcement.** `viewControl` is not a courtesy flag:
in `human` mode the platform rejects agent input outright.

```typescript
await client.browser.viewControl(sandbox.runtimeId, browserId, "human");
// agent fill() now throws: "The runtime is not in a state that allows this operation."
```

**Handback and resume.** The human completes the MFA in the live view;
control returns with `agent` mode and the automation drives on to completion.

## The verified handoff proof

Measured end-to-end on the live platform, full transcript in
[`results/typescript/handoff-proof.txt`](results/typescript/handoff-proof.txt):

```
live view serves a human-openable link: true
human mode hard-rejects agent input: true
handback restores agent control: true
flow completes through the MFA wall: true
verdict: HANDOFF PROOF HOLDS
```

Four independent checks, each machine-verified, and the program exits
non-zero if any one fails. The enforcement check matters most: the suite
deliberately attempts an agent action *during* human mode and requires the
platform to reject it — a handoff that can't exclude the agent is not a
handoff, and this guide proves exclusion rather than describing it.

## Running it with yourself in the loop

```bash
npm start -- --human
```

The same flow, but the handoff is real: the program prints the live-view
link after reaching the MFA wall. Open it — you are watching the browser
inside the runtime, live. Type the code `482916` and click Verify. The
program detects completion and hands control back to the agent. You were
the human in the loop; nothing about the run was simulated.

## Reproduction

```bash
git clone https://github.com/gravixlayer/guides.git
cd guides/human-in-the-loop
export GRAVIXLAYER_API_KEY=...     # the only secret — app.gravixlayer.ai

# typescript
(cd typescript && npm install && npm start)  # the machine-checked contract proof
(cd typescript && npm test)  # verdict logic, transition order, cleanup

# python — same guide, same evidence
(cd python && pip install -r requirements.txt && python3 main.py)

# go — same guide, same evidence
(cd go && go run .)
```

Everything is destroyed afterwards, with cleanup failures surfaced rather
than swallowed.
