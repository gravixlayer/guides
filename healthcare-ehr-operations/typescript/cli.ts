#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { EHR_APP, PATIENT, ORDERS, orderEntryActions, renderReport, verifySafety, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — MedChart EHR 9…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/ehr && rm -f /tmp/ehr/orders.jsonl /tmp/ehr/refusals.jsonl");
  await machine.file.write("/tmp/ehr/patient.json", JSON.stringify(PATIENT));
  await machine.file.write("/tmp/ehr/app.py", EHR_APP);
  await sh("cd /tmp/ehr && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/ehr/anchors.json")).stdout.trim());

  console.log(`entering ${ORDERS.length} medication orders — the safety gate is live…`);
  for (const order of ORDERS) {
    await desktop.act(machine.runtimeId, { actions: orderEntryActions(anchors, order), settleMs: 400, timeoutMs: 20000 });
    console.log(`  signed: ${order.medication} (${order.expect === "ordered" ? "safe" : "contraindicated — must refuse"})`);
  }
  await sleep(800);

  const ordersLog = (await sh("cat /tmp/ehr/orders.jsonl 2>/dev/null")).stdout.trim();
  const refusalsLog = (await sh("cat /tmp/ehr/refusals.jsonl 2>/dev/null")).stdout.trim();
  const orders = ordersLog.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const refusals = refusalsLog.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  console.log();
  console.log(renderReport(orders, refusals, (Date.now() - started) / 1000));
  process.exit(verifySafety(orders, refusals).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
