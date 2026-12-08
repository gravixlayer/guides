#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  bootstrapPortal, signIn, watch, controlIdleDeath, captureSessionCookie, renderReport,
  WATCH_MS, type MachineLike,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — portal fixture, monitor session, control session…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await bootstrapPortal(machine);

  console.log("signing in the monitor — once, for the whole watch…");
  const { browserId: monitorBrowser } = await machine.browser.open({ headless: true });
  await signIn(machine, monitorBrowser);

  console.log("signing in the control — it goes idle immediately…");
  const { browserId: controlBrowser } = await machine.browser.open({ headless: true });
  await signIn(machine, controlBrowser);
  const controlCookie = await captureSessionCookie(machine, controlBrowser);
  await machine.browser.close(controlBrowser).catch(() => {});
  // the control session is never touched again — the portal must kill it

  console.log(`watching for ${WATCH_MS / 1000}s at 6s cadence — portal expires idle sessions at 20s…`);
  // probe the control mid-watch: by 35s in, its token is far past the 20s
  // idle expiry — definitive proof while the watch continues uninterrupted
  const probeAt35s = (async () => {
    await new Promise((r) => setTimeout(r, 35_000));
    return controlIdleDeath(machine, controlCookie);
  })();
  const [result, controlDied] = await Promise.all([watch(machine, monitorBrowser, WATCH_MS), probeAt35s]);
  result.controlDied = controlDied;
  await machine.browser.close(monitorBrowser).catch(() => {});

  console.log();
  console.log(renderReport(result, (Date.now() - started) / 1000));
  const correct = result.unauthorizedCount === 0 && result.reLoginCount === 0
    && result.transitions.filter((t) => t.sid === "SHP-101").length >= 2
    && result.controlDied;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
