#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  PUBLISHER, PORTAL_PORT, EXPECTED, verifyPlacements, renderReport, type MachineLike,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — publisher fixture, one real browser…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/publisher.py", PUBLISHER);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/publisher.py >/workspace/pub.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/article`], timeout: 60 });
  if (!ready.success) throw new Error("publisher never became ready");

  // control: what a bot-class client is served — the sanitized shell
  const control = await machine.runCmd("curl", { args: ["-s", `http://127.0.0.1:${PORTAL_PORT}/article`], timeout: 15 });
  const shellClean = !control.stdout.includes("adserving") && !control.stdout.includes("ad-slot");
  console.log(`control (curl): ${shellClean ? "clean shell served — evasion reproduced" : "saw ad content — unexpected"}`);

  const { browserId } = await machine.browser.open({ headless: true });
  const result = await verifyPlacements(machine, browserId);
  await machine.browser.close(browserId).catch(() => {});

  console.log();
  console.log(renderReport(result, shellClean, (Date.now() - started) / 1000));
  const correct =
    result.placements.length === EXPECTED.totalAds &&
    result.brandPlacements === EXPECTED.brandPlacements &&
    result.violations.length === EXPECTED.brandViolations &&
    result.violations[0]?.adId === EXPECTED.violatingAdId &&
    shellClean;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
