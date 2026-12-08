#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { LEDGER_APP, CLOSE_SCHEDULE, renderReport, verifyClose, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the closing desktop…");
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

  await sh("mkdir -p /tmp/close");
  await machine.file.write("/tmp/close/ledger.py", LEDGER_APP);
  await sh("cd /tmp/close && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 ledger.py > ledger.log 2>&1 & sleep 4; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/close/anchors.json")).stdout.trim());

  console.log(`keying ${CLOSE_SCHEDULE.length} adjusting entries through the GUI — pixels only…`);
  for (const line of CLOSE_SCHEDULE) {
    for (const field of ["account", "memo", "debit", "credit"] as const) {
      const value = line[field];
      if (!value) continue;
      const a = anchors[field];
      await desktop.click(machine.runtimeId, a[0], a[1]);
      await sleep(280);
      await desktop.type(machine.runtimeId, value);
      await sleep(220);
    }
    const p = anchors.post;
    await desktop.click(machine.runtimeId, p[0], p[1]);
    await sleep(800);
    console.log(`  posted ${line.account}`);
  }

  const raw = (await sh("cat /tmp/close/journal.jsonl 2>/dev/null")).stdout.trim();
  const lines = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));

  console.log();
  console.log(renderReport(lines, (Date.now() - started) / 1000));
  process.exit(verifyClose(lines).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
