#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  PORTAL, PORTAL_PORT, CARRIERS, EXPECTED, trackOne, renderReport, type MachineLike, type TrackResult,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — three carrier portal fixtures…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/fastline/track`], timeout: 60 });
  if (!ready.success) throw new Error("portal fixture never became ready");

  // the batch shape: parallel browser lanes, one per carrier
  console.log("tracking six shipments across three carriers — parallel lanes…");
  const results: TrackResult[] = [];
  await Promise.all(CARRIERS.map(async (carrier) => {
    const { browserId } = await machine.browser.open({ headless: true });
    try {
      for (const sid of carrier.shipments) {
        results.push(await trackOne(machine, browserId, carrier, sid));
      }
    } finally {
      await machine.browser.close(browserId).catch(() => {});
    }
  }));
  results.sort((a, b) => a.sid.localeCompare(b.sid));

  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  const correct = results.every((r) => EXPECTED.normalized[r.sid] === r.normalized)
    && results.filter((r) => r.normalized === "exception").length === EXPECTED.exceptionCount;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
