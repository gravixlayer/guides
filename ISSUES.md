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

### C1-2 — VS Code first-run onboarding is two modal screens — **fixed**

**Found:** after the interpreter fix, the oracle probe still scored 0.0.

**Root cause:** VS Code's first launch presents a Copilot sign-in nudge
followed by a "Make It Yours" theme picker — both modal. Input synthesis
was never broken (clicks land exactly, proven by live experiment); the
probe simply didn't clear both screens before driving the UI.

**Evidence:** `results/verify/oracle/step_*.png` — typed command visible in
the palette behind the modal flow.

**Fix:** probe clicks through both screens exactly as a person would —
kept, so verification still passes on an unsuppressed image. Template
suppression implemented: `osworld.Dockerfile` pre-seeds
`~/.config/Code/User/globalStorage/state.vscdb` (VS Code's own
application-storage db) with `__$__isNewStorageMarker = false` and
`welcomeOnboarding.state = true`, plus a `settings.json` pinning the
overlay's setting gate off and neutralizing the rest of the modal class
(classic welcome page, walkthroughs, experiments re-arming the overlay,
workspace trust, window restore after a killed episode). The gates are
upstream's own — `startupPage.ts` shows the overlay only when
`storageService.isNew(APPLICATION)` and the completion key are unset —
so a seeded install reads as a returning session on every launch.
Validation lands with the next template rebuild + re-probe (the
content-hash name changes; the seeded template is a fresh template).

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

### C1-5 — Chrome-for-testing enforced first-run welcome swallows task navigation — **fixed**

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
hash changes → fresh template. **Validated:** the rebuilt template
passed the full `--verify` run (all three probes, 2 Dec) and the first
real benchmark lane — the previously-swallowing task presented and
scored.

### C1-6 — Transient in-guest screenshot loss mid-episode — **hardened**

**Found:** lane-0's trajectory records
`FileNotFoundError: step_8_….png` at 15:25 — one screenshot file never
materialized. Upstream archived the incomplete attempt and retried the
episode, which then completed.

**Status:** unreproduced beyond the single occurrence; possibly a
guest-server hiccup under the first moments of load. Mitigation shipped:
`SshTunnel` now supervises its `ssh -N -L` process — a mid-episode
gateway drop respawns it under exponential backoff instead of failing
every guest endpoint (screenshots, setup, execution, recording) for the
episode's remainder. Covered by `provider/test_tunnel.py`. Recorded here
for visibility — if it recurs it will correlate with guest server logs.

### C1-7 — Evaluator false positives from setup-failure tasks: verified, documented — **upstream**

**Found:** task `3299584d` (remove funbrain.com from Chrome startup pages)
scored **1.0** while its own trajectory shows fifteen steps of pure
flailing — the agent never opened settings once.

**Verified root cause — not speculation:** the task setup writes the
funbrain startup entry with
`jq '. + {...}' ~/.config/google-chrome/Default/Preferences`. `jq` does
not exist in the template (nor in a stock ubuntu:24.04), and the
Preferences file itself does not exist before Chrome's first launch —
setup runs before launch. Two independent failures guarantee the funbrain
state is never created, so the evaluator's "it is gone" check passes
trivially. Evidence chain: grep of the template (zero jq), the full
trajectory (no settings interaction in any step), the evaluator config
(read directly from the upstream checkout).

**Lesson encoded in the guide:** a benchmark score is a claim about a
machine state transition; whenever a score looks surprising in either
direction, read the trajectory and the evaluator config before believing
it. The README's results table carries per-task verdicts for exactly
this reason.

### C1-8 — Teardown race: "runtime is already terminated" rejected as failure — **fixed**

**Found:** a lane crashed at teardown with
`GravixLayerBadRequestError: runtime is already terminated`, rejecting the
lane's promise and skipping result collection for the whole run.

**Root cause:** `delete_runtime` treated "not found" as success (the
correct end state) but not the semantically identical "already
terminated" — the control plane words the same condition differently
depending on which path terminated the runtime first.

**Fix:** provider `lifecycle.py` now treats every phrasing of
"already in the terminal state" as success. Kill is idempotent in intent.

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

## C1-9 — verified: clicks execute exactly as commanded; the misses are the model's, and chrome opens unmaximized

Status: click-chain verified correct; window-state fidelity question open.

Frame-level verification of the failing episodes, prompted by artifact
review (2026-12-02):

- **The coordinate pipeline is correct end to end.** Upstream's
  anthropic agent resizes screenshots to its API resolution (1280×720)
  and scales the model's output coordinates back by the 1.5× factor
  (`mm_agents/anthropic/main.py` — `resize_factor` applied in
  `_parse_action`). Executed clicks exceed x=1280 in the trajectories,
  which proves the scaling is active. Extracted frames show the mouse
  cursor at the exact pixel the trajectory records — trajectory,
  execution, and recording all agree.
- **The misses are genuine model grounding failures.** In the
  do-not-track episode the model clicks (719, 86) for Chrome's menu.
  The menu button sits at ≈(950, 75). Even in the model's own
  downscaled coordinate space the click is ~150 px off target — no
  coordinate-mapping explanation exists; the model simply mislocalizes.
  claude-haiku-4-5 is the cheapest tier; stronger models are expected to
  ground better, which is a benchmarkable claim — the pipeline measures
  it honestly either way.
- **The clicks land in dead UI, which is why the videos looked static.**
  (719, 86) is inside the tab strip / title-bar drag area. Clicking
  there produces no visible change — correctly read by reviewers as
  "nothing happening". The annotated videos now burn a ring marker at
  every executed pointer position, so intent vs outcome is visible
  rather than inferred (annotate_episode.py, regenerated artifacts).
- **FIXED AND VALIDATED — windowed vs maximized.** `--start-maximized`
  in the shim; A/B re-run of the identical batch (same tasks, same model,
  same step cap) confirms visually that chrome fills 1920×1080 edge to
  edge, and the failure quality transformed: the same model's menu clicks
  moved from (719, 86) — dead tab-strip — to (1442, 72), the live toolbar
  neighborhood of the actual target. The score stopped measuring a
  window-manager artifact. Aggregate unchanged on the tiny 3-task sample
  (1/3 both ways; the keyboard-shortcut solve reproduces), which is the
  honest statement — the fix removes environmental sabotage, it does not
  make a weak model strong. Two adjacent bugs found and fixed in the
  validation itself: upstream's runner silently skips tasks with existing
  lane results, so re-runs executed zero episodes and collect() re-merged
  stale artifacts as a fake summary (lane dirs are now wiped per run —
  they are scratch, never inputs); and a transient platform-side outage
  (Cloudflare 521) mid-build left a registered-but-unbuildable template
  record, cleared manually. In every episode
  chrome opens as a floating window covering roughly half the screen.
  That shrinks every click target in the model's already-downscaled
  view, and it diverges from typical desktop usage (and possibly from
  upstream's reference images — their AMI window state is not visible
  from the repo). Before changing anything: establishing what upstream's
  reference environment actually does is required, because forcing
  `--start-maximized` in the shim would make our numbers non-comparable
  if upstream runs windowed. Tracked here until verified.
