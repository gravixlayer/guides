#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { ERP_APP, INVOICES, renderReport, verifyBatch, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the ERP AP console…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  click(id: string, x: number, y: number): Promise<unknown>;
  type(id: string, text: string): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/erp");
  await machine.file.write("/tmp/erp/console.py", ERP_APP);
  await sh("cd /tmp/erp && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 console.py > console.log 2>&1 & sleep 4; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/erp/anchors.json")).stdout.trim());

  console.log(`keying ${INVOICES.length} invoices through the GUI — pixels only…`);
  const entryStart = Date.now();
  for (const inv of INVOICES) {
    for (const field of ["vendor", "invoice_no", "invoice_date", "amount", "cost_center"] as const) {
      const a = anchors[field];
      await desktop.click(machine.runtimeId, a[0], a[1]);
      await sleep(240);
      await desktop.type(machine.runtimeId, inv[field]);
      await sleep(180);
    }
    const p = anchors.post;
    await desktop.click(machine.runtimeId, p[0], p[1]);
    await sleep(650);
    console.log(`  posted ${inv.invoice_no}`);
  }
  const entrySeconds = (Date.now() - entryStart) / 1000;

  const raw = (await sh("cat /tmp/erp/invoices.jsonl 2>/dev/null")).stdout.trim();
  const lines = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));

  console.log();
  console.log(renderReport(lines, entrySeconds, (Date.now() - started) / 1000));
  process.exit(verifyBatch(lines).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
