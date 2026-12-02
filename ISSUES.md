# Issues found in live verification

Every defect, sharp edge, and platform behavior discovered while running
these guides against the live platform. Ordered by discovery. Statuses:
**fixed** (shipped in this repo), **open** (reproducible, not yet fixed),
**upstream** (belongs to the third-party project, not us).

## OSWorld evaluation (C1)

### C1-1 — In-guest interpreter mismatch: task tooling invisible to the agent — **fixed**

**Found:** verification probe episodes no-op'd; pyautogui actions executed
without error but the desktop never changed.

**Root cause:** the upstream controller posts `["python", "-c", ...]` to the
in-guest server's `/execute`. systemd units do not inherit the Docker
image's `ENV PATH`, so bare `python` resolved to the image's uv-installed
Python 3.14 — which has none of the task tooling (pyautogui, xdotool,
Xlib). Actions "ran" in an interpreter that couldn't affect the display.

**Evidence:** `results/verify/` first-round recordings — mouse never moves.

**Fix:** template-level. The server unit pins `PATH` through
`/opt/osworld/bin`, a shim directory mapping only the python/pip names to
the system interpreter that owns the tooling — matching how upstream's
own images behave. `osworld.Dockerfile`. Also introduced content-addressed
template names (`osworld-<hash>` over Dockerfile + build script + guest
server tree) so a fixed template can never be masked by stale reuse.

**Note:** the bare-`python` dependency is upstream's design; a contribution
making the controller interpreter explicit is a tracked follow-up.

### C1-2 — VS Code first-run onboarding is two modal screens — **fixed (probe), open (template)**

**Found:** after the interpreter fix, the oracle probe still scored 0.0.

**Root cause:** VS Code's first launch presents a Copilot sign-in nudge
followed by a "Make It Yours" theme picker — both modal. Input synthesis
was never broken (clicks land exactly, proven by live experiment); the
probe simply didn't clear both screens before driving the UI.

**Evidence:** `results/verify/oracle/step_*.png` — typed command visible in
the palette behind the modal flow.

**Fix:** probe now clicks through both screens exactly as a person would.
**Open remainder:** suppress onboarding at template level (pre-seeded
user state) — tracked in TRACKING.md; upstream's older images predate
this onboarding.

### C1-3 — Parallel benchmark lanes race upstream's result-dir archiving — **fixed**

**Found:** three concurrent `run.py` lanes sharing one `--result_dir`
crashed before executing a single step:
`FileNotFoundError` in `lib_run_errors.py` `archive_incomplete_attempt`
(`os.rename` of a path another lane had moved).

**Root cause:** upstream archives incomplete attempts by *moving*
directories inside the shared result tree; concurrent lanes race those
moves. Upstream's design assumes one process per result tree.

**Fix:** harness assigns each lane its own `result_dir` (`runs/lane-N/…`);
`collect()` merges recursively. Commit `fix: per-lane result directories`.

### C1-4 — Episodes can stall forever on live-web task setup — **fixed (harness), upstream (root)**

**Found:** a chrome task whose setup opens external sites
(lonelyplanet.com) never advanced past setup — zero steps in 10+ minutes;
the whole run hung.

**Root cause:** upstream tasks depend on live websites whose reachability
and content are outside the benchmark's control; there is no per-episode
timeout anywhere in upstream's runner.

**Fix:** per-lane wall-clock budgets in the harness —
`tasks × (45s/step + 5min setup)`; an over-budget lane is killed and its
unfinished tasks are simply never scored. Verified in practice: lanes 1–2
of run 4 hit the budget, were killed, and the run completed and reported.

### C1-5 — Chrome-for-testing enforced first-run welcome swallows task navigation — **fixed (in rebuild)**

**Found:** the first completed episode scored 0.0; frame-by-frame
inspection of the recording showed why. At t=5s and t=50s the screen is
identical — a full-screen enforced welcome ("The browser that gets more
done — Start Chromium") plus a "Sign in to Chromium" dialog. In the final
frame the agent *had* dismissed the dialog — but the task's setup URL
**never became a tab**: first-run interception consumed the initial
navigation, so the episode's intended start state never existed. The
agent was graded on a task that never presented itself.

**Root cause:** upstream task configs launch the browser with plain
`google-chrome --remote-debugging-port=1337 URL` — no first-run flags.
Upstream's images predate chrome's enforced welcome; our template builds
on the current chrome-for-testing stable, which has it.

**Evidence:** run-4 lane-0 recording frames (documented above), plus a
direct probe: fresh runtime, launch with URL, screenshot shows only the
welcome interstitial — the page never loads.

**Fix:** first-run suppression in the template's chrome *shim* —
`/usr/local/bin/google-chrome` is the funnel every invocation passes
through, so `--no-first-run --no-default-browser-check
--disable-session-crashed-bubble --hide-crash-restore-bubble` ride with
benchmark launches no matter how upstream constructs them. (Crash-restore
bubbles matter because episodes end with the browser killed.) Content
hash changes → fresh template. **Validation pending** — being rebuilt
and re-probed now.

### C1-6 — Transient in-guest screenshot loss mid-episode — **open**

**Found:** lane-0's trajectory records
`FileNotFoundError: step_8_….png` at 15:25 — one screenshot file never
materialized. Upstream archived the incomplete attempt and retried the
episode, which then completed.

**Status:** un reproduced beyond the single occurrence; possibly a
guest-server hiccup under the first moments of load. Recorded here for
visibility — if it recurs it will correlate with guest server logs.

## Ephemeral CI (S2)

### S2-1 — *(none found)* — **clean**

All four acceptance scenarios (demo, real repo, failing suite, hostile
input) behave per spec across repeated live runs; hardened
clone/checkout argument construction (`--` separators, validated refs)
added preventively after review, before any exploit was observed.

## Download-then-process (B5)

### B5-1 — Intermittent sign-in failure: synchronization, not input — **fixed**

**Found:** early runs intermittently failed to reach the reports page. A
keyboard defect in the browser plane was initially suspected and
documented as such — **wrongly**.

**Root cause (corrected with evidence):** direct experiments proved the
`fill` action lands text exactly. The failures were actions racing a
still-loading page — missing application-level synchronization.

**Fix:** the guide now teaches the correct primitive set — `navigate` for
settlement plus poll-confirm on every step. 4/4 consecutive successful
runs at 7.4–7.9 s end-to-end afterwards.

### B5-2 — Browser download files are UUID-named on disk — **documented behavior**

The downloads API reports `filename` (the real name) but the file on disk
is `<downloads-dir>/<uuid>`. Correct usage: trust the API's `path` field
as the source of truth, never reconstruct paths from filenames. The guide
implements exactly this; noted here because it surprises.

## Platform / infrastructure

### P-1 — Jumpbox SSH instability during long operations — **operational note**

Repeated ssh session drops and multi-second hangs during the verification
sessions (AWS us-east jumpbox). Mitigations: `nohup`/`setsid` for every
long run, small idempotent commands, `scp` of files instead of heredocs.
Not a platform defect — recorded because it shaped the workflow.
