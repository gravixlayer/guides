#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { scaffoldAndRun, proveWarmResume, renderReport, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();
  const started = Date.now();

  console.log("scaffolding the project into its machine…");
  const env = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
  try {
    const scaffold = await scaffoldAndRun(env);
    console.log("proving warm resume — pause, resume, still serving…");
    const warm = await proveWarmResume(env);
    console.log("\n" + renderReport(scaffold, warm, (Date.now() - started) / 1000));
    return scaffold.healthy && scaffold.servingHtml && warm.survivedPause ? 0 : 1;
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
