#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { LOS_APP, APPLICATIONS, applicationEntryActions, renderReport, verifyPipeline, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — LoanDesk LOS 7…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/los && rm -f /tmp/los/pipeline.jsonl");
  await machine.file.write("/tmp/los/app.py", LOS_APP);
  await sh("cd /tmp/los && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/los/anchors.json")).stdout.trim());

  console.log(`submitting ${APPLICATIONS.length} applications — pixel entry, real underwriting…`);
  for (const app of APPLICATIONS) {
    await desktop.act(machine.runtimeId, { actions: applicationEntryActions(anchors, app), settleMs: 400, timeoutMs: 20000 });
    console.log(`  submitted: ${app.application_id} — ${app.borrower}`);
  }
  await sleep(800);

  const log = (await sh("cat /tmp/los/pipeline.jsonl 2>/dev/null")).stdout.trim();
  const records = log.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  console.log();
  console.log(renderReport(records, (Date.now() - started) / 1000));
  process.exit(verifyPipeline(records).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
