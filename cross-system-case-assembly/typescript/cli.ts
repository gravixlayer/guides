#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { SYSTEM_A_APP, SYSTEM_B_APP, CASE_TRUTH, exportButtonActions, renderReport, verifyAssembly, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — two systems that never integrated…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/case && rm -f /tmp/case/export_a.json /tmp/case/export_b.json");
  await machine.file.write("/tmp/case/system_a.json", JSON.stringify({
    insured: CASE_TRUTH.insured, policy_no: CASE_TRUTH.policy_no, coverage_limit: CASE_TRUTH.coverage_limit,
  }));
  await machine.file.write("/tmp/case/system_b.json", JSON.stringify({
    claim_id: CASE_TRUTH.claim_id, loss_amount: CASE_TRUTH.loss_amount,
    loss_date: CASE_TRUTH.loss_date, status: CASE_TRUTH.status,
  }));
  await machine.file.write("/tmp/case/system_a.py", SYSTEM_A_APP);
  await machine.file.write("/tmp/case/system_b.py", SYSTEM_B_APP);
  await sh(
    "cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_a.py > a.log 2>&1 & " +
    "cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_b.py > b.log 2>&1 & sleep 4; " +
    "rm -f /tmp/case/system_a.json /tmp/case/system_b.json; echo up",
  );

  // the proof shape: exports do not exist before the pixels cause them
  const before = await sh("ls /tmp/case/export_a.json /tmp/case/export_b.json 2>&1");
  if (!before.stdout.includes("No such file") && !before.stderr?.includes("No such file")) {
    throw new Error("exports existed before invocation — the proof shape is broken");
  }

  const anchorsA = JSON.parse((await sh("cat /tmp/case/anchors_a.json")).stdout.trim());
  const anchorsB = JSON.parse((await sh("cat /tmp/case/anchors_b.json")).stdout.trim());

  console.log("invoking PolicyAdmin export — File menu, pixel navigation…");
  await desktop.act(machine.runtimeId, { actions: exportButtonActions(anchorsA.export_button), settleMs: 400, timeoutMs: 10000 });
  console.log("invoking ClaimsDesk export — File menu, pixel navigation…");
  await desktop.act(machine.runtimeId, { actions: exportButtonActions(anchorsB.export_button), settleMs: 400, timeoutMs: 10000 });
  await sleep(1000);

  // exports must now exist — caused by the menu navigation
  const exportA = (await sh("cat /tmp/case/export_a.json 2>/dev/null")).stdout.trim();
  const exportB = (await sh("cat /tmp/case/export_b.json 2>/dev/null")).stdout.trim();
  if (!exportA || !exportB) throw new Error(`menu navigation did not produce exports — a: ${!!exportA}, b: ${!!exportB}`);

  const facts = { ...JSON.parse(exportA), ...JSON.parse(exportB) };
  console.log();
  console.log(renderReport(facts, (Date.now() - started) / 1000));
  process.exit(verifyAssembly(facts).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
