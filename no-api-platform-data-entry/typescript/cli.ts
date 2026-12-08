#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { LEGACY_APP, CLAIMS, claimActions, renderReport, verifyRecords, type MachineLike, type EnteredRecord } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one desktop machine — the legacy claims console…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;

// the pixel plane is opt-in — enable display input/output before driving the GUI
await (gx.runtime as unknown as { desktop: { enable(id: string): Promise<unknown> } }).desktop.enable(machine.runtimeId);
await new Promise((r) => setTimeout(r, 8000));

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  // install the fixture application and launch it on the desktop session —
  // the discovered X authority path authenticates us to the session display
  await machine.file.write("/tmp/legacyapp.py", LEGACY_APP);
  await sh("XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 /tmp/legacyapp.py > /tmp/app.log 2>&1 & sleep 4; echo launched");
  const alive = await sh("ps aux | grep -c [l]egacyapp");
  if (parseInt(alive.stdout.trim(), 10) < 1) throw new Error("the legacy application failed to start — check /tmp/app.log");

  // discover the widget anchors the application published — never assumed
  const anchorRead = await sh("cat /tmp/legacydb/anchors.json 2>/dev/null");
  if (!anchorRead.stdout.trim()) throw new Error("application published no anchors — window may not have mapped");
  const anchors = JSON.parse(anchorRead.stdout.trim());

  console.log(`entering ${CLAIMS.length} claims through the GUI — one server-side batch each…`);
  const desktop = gx.runtime.desktop as unknown as {
    act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
  };
  for (const claim of CLAIMS) {
    await desktop.act(machine.runtimeId, {
      actions: claimActions(anchors, claim),
      settleMs: 350,
      timeoutMs: 12000,
    });
    console.log(`  entered ${claim.id}`);
  }

  // verification reads the application's own database — backend truth
  const db = await sh("cat /tmp/legacydb/records.jsonl 2>/dev/null");
  const records: EnteredRecord[] = db.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

  console.log();
  console.log(renderReport(records, (Date.now() - started) / 1000));
  process.exit(verifyRecords(records).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
