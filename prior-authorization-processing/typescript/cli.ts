#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { EHR_APP, PAYER_APP, CLINICAL, NPI, exportButtonActions, payerEntryActions, expectedAuth, renderReport, verifyAuth, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the EHR and the payer console…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/pa && rm -f /tmp/pa/referral.json /tmp/pa/authlog.jsonl");
  await machine.file.write("/tmp/pa/clinical.json", JSON.stringify(CLINICAL));
  await machine.file.write("/tmp/pa/ehr.py", EHR_APP);
  await machine.file.write("/tmp/pa/payer.py", PAYER_APP);
  await sh(
    "cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 ehr.py > ehr.log 2>&1 & " +
    "cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 payer.py > payer.log 2>&1 & sleep 4; " +
    "rm -f /tmp/pa/clinical.json; echo up",
  );

  // the proof shape: the referral export does not exist before the pixels cause it
  const before = await sh("ls /tmp/pa/referral.json 2>&1");
  if (!before.stdout.includes("No such file") && !before.stderr?.includes("No such file")) {
    throw new Error("referral export existed before invocation — proof shape broken");
  }

  console.log("invoking the EHR referral export — File menu, pixel navigation…");
  const ehrAnchors = JSON.parse((await sh("cat /tmp/pa/anchors_ehr.json")).stdout.trim());
  await desktop.act(machine.runtimeId, { actions: exportButtonActions(ehrAnchors.export_button), settleMs: 400, timeoutMs: 10000 });
  await sleep(800);

  const referral = (await sh("cat /tmp/pa/referral.json 2>/dev/null")).stdout.trim();
  if (!referral) throw new Error("menu navigation did not produce the referral export");
  const facts = { ...JSON.parse(referral), npi: NPI };
  console.log(`  exported: ${facts.patient_id} · ${facts.diagnosis_code} · ${facts.procedure_code}`);

  console.log("entering the payer console — one server-side batch, validation is real…");
  const payerAnchors = JSON.parse((await sh("cat /tmp/pa/anchors_payer.json")).stdout.trim());
  await desktop.act(machine.runtimeId, { actions: payerEntryActions(payerAnchors, facts), settleMs: 500, timeoutMs: 20000 });
  await sleep(1200);

  const log = (await sh("cat /tmp/pa/authlog.jsonl 2>/dev/null")).stdout.trim();
  const logged = log ? (JSON.parse(log.split("\n")[0]).auth as string) : "";

  const result = { logged, expected: expectedAuth() };
  console.log();
  console.log(renderReport(result, (Date.now() - started) / 1000));
  process.exit(verifyAuth(result).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
