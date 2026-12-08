#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { TRACKER_APP, INVOICER_APP, HOURS, exportButtonActions, invoiceEntryActions, renderReport, verifyInvoices, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the tracker and the invoice writer…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/of && rm -f /tmp/of/hours_export.csv /tmp/of/invoices.jsonl");
  await machine.file.write("/tmp/of/hours.json", JSON.stringify(HOURS));
  await machine.file.write("/tmp/of/tracker.py", TRACKER_APP);
  await machine.file.write("/tmp/of/invoicer.py", INVOICER_APP);
  await sh(
    "cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 tracker.py > t.log 2>&1 & " +
    "cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 invoicer.py > i.log 2>&1 & sleep 4; " +
    "rm -f /tmp/of/hours.json; echo up",
  );

  const before = await sh("ls /tmp/of/hours_export.csv 2>&1");
  if (!before.stdout.includes("No such file") && !before.stderr?.includes("No such file")) {
    throw new Error("export existed before invocation — proof shape broken");
  }

  console.log("invoking the tracker export — pixels only…");
  const trackerAnchors = JSON.parse((await sh("cat /tmp/of/anchors_tracker.json")).stdout.trim());
  await desktop.act(machine.runtimeId, { actions: exportButtonActions(trackerAnchors.export_button), settleMs: 400, timeoutMs: 10000 });
  await sleep(800);

  const csv = (await sh("cat /tmp/of/hours_export.csv 2>/dev/null")).stdout.trim();
  if (!csv) throw new Error("the pixel click did not produce the export");
  const rows = csv.split("\n").slice(1).filter(Boolean).map((line) => {
    const [consultant, client, hours, rate] = line.split(",");
    return { consultant, client, hours, rate };
  });
  console.log(`  exported ${rows.length} rows — entering invoices…`);

  const invoicerAnchors = JSON.parse((await sh("cat /tmp/of/anchors_invoicer.json")).stdout.trim());
  for (const row of rows) {
    await desktop.act(machine.runtimeId, { actions: invoiceEntryActions(invoicerAnchors, row), settleMs: 400, timeoutMs: 20000 });
    console.log(`  entered: ${row.consultant} · ${row.client} · ${row.hours}h`);
  }
  await sleep(1000);

  const log = (await sh("cat /tmp/of/invoices.jsonl 2>/dev/null")).stdout.trim();
  const invoices = log.split("\n").filter(Boolean).map((l) => JSON.parse(l));

  console.log();
  console.log(renderReport(invoices, (Date.now() - started) / 1000));
  process.exit(verifyInvoices(invoices).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
