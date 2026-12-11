#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { TERMINAL_APP, POLICIES, policyEntryActions, renderReport, verifyStore, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the 3270 policy terminal…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/mf");
  await machine.file.write("/tmp/mf/policies.json", JSON.stringify([...POLICIES]));
  await machine.file.write("/tmp/mf/terminal.py", TERMINAL_APP);
  await sh("cd /tmp/mf && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 terminal.py > t.log 2>&1 & sleep 4; rm -f /tmp/mf/policies.json; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/mf/anchors.json")).stdout.trim());

  console.log(`entering ${POLICIES.length} policies — transaction-driven, positional, keyboard-only…`);
  for (const policy of POLICIES) {
    await desktop.act(machine.runtimeId, { actions: policyEntryActions(anchors.screen, policy), settleMs: 400, timeoutMs: 20000 });
    console.log(`  committed: ${policy.policy_no} — ${policy.insured}`);
  }
  await sleep(800);

  const storeRaw = (await sh("cat /tmp/mf/store.json 2>/dev/null")).stdout.trim();
  const store = storeRaw ? JSON.parse(storeRaw) : { entered: [] };
  console.log();
  console.log(renderReport(store, (Date.now() - started) / 1000));
  process.exit(verifyStore(store).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
