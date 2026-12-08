#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  CONSOLES, PORTAL_PORT, APPS, probeEmployeeAccess, deprovision, renderReport, type MachineLike,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — three admin console fixtures…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/consoles.py", CONSOLES);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/consoles.py >/workspace/consoles.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/teamchat/login`], timeout: 60 });
  if (!ready.success) throw new Error("consoles never became ready");

  // baseline: the employee's access works everywhere before offboarding
  console.log("baseline: probing employee access before offboarding…");
  const before: Record<string, boolean> = {};
  for (const app of APPS) {
    before[app.id] = await probeEmployeeAccess(machine, app.id);
    console.log(`  ${app.id}: ${before[app.id] ? "access active" : "already denied"}`);
  }

  // deprovision in all three consoles — parallel, as IT would want it
  console.log("deprovisioning across all consoles — parallel…");
  const endStates: Record<string, string> = {};
  await Promise.all(APPS.map(async (app) => {
    endStates[app.id] = await deprovision(machine, app);
  }));

  // the only proof that matters: the employee's own login is now denied
  console.log("verifying: probing employee access after offboarding…");
  const after: Record<string, boolean> = {};
  for (const app of APPS) {
    after[app.id] = await probeEmployeeAccess(machine, app.id);
    console.log(`  ${app.id}: ${after[app.id] ? "STILL GRANTED" : "denied"}`);
  }

  console.log();
  console.log(renderReport(endStates, before, after, (Date.now() - started) / 1000));
  const correct = Object.values(before).every(Boolean) && !Object.values(after).some(Boolean)
    && endStates.teamchat === "deleted" && endStates.crmplus === "deleted" && endStates.legacyhr === "disabled";
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
