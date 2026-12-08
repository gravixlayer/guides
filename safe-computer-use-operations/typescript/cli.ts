#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { RECORDS_APP, RECORDS, planDeletions, renderSimulation, deletionActions, renderReport, verifyStore, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — RecordsKeeper 2, destructive work ahead…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/rk");
  await machine.file.write("/tmp/rk/records.json", JSON.stringify(RECORDS));
  await machine.file.write("/tmp/rk/app.py", RECORDS_APP);
  await sh("cd /tmp/rk && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; rm -f /tmp/rk/records.json; echo up");

  const plan = planDeletions(RECORDS);
  console.log();
  console.log(renderSimulation(plan, RECORDS));
  console.log();

  const anchors = JSON.parse((await sh("cat /tmp/rk/anchors.json")).stdout.trim());
  console.log("executing approved deletions — one server-side batch…");
  await desktop.act(machine.runtimeId, { actions: deletionActions(plan.approved, anchors), settleMs: 400, timeoutMs: 15000 });
  await sleep(800);

  const store = JSON.parse((await sh("cat /tmp/rk/store.json")).stdout.trim());
  console.log();
  console.log(renderReport(store, plan, (Date.now() - started) / 1000));
  process.exit(verifyStore(store).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
