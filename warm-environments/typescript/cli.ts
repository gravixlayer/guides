#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { measureWarmth, renderReport, type RuntimeLike, type WarmMeasurement } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();

  console.log("cold-creating the customer environment…");
  const createStart = Date.now();
  const env = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
  const coldCreateMs = Date.now() - createStart;

  try {
    console.log("preparing once — project, dependencies, state…");
    const m = await measureWarmth(env, coldCreateMs);
    const measurement: WarmMeasurement = { coldCreateMs, ...m, speedup: coldCreateMs / Math.max(m.warmWakeMs, 1) };
    console.log("\n" + renderReport(measurement));
    return measurement.stateSurvived ? 0 : 1;
  } finally {
    await env.kill().catch(() => {});
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
