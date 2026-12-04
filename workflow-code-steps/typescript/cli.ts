#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { runPipeline, renderReport, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();
  const started = Date.now();

  const createMachine = async () => (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
  console.log("running the pipeline — every step isolated in its own machine…");
  const results = await runPipeline(createMachine);
  console.log("\n" + renderReport(results, (Date.now() - started) / 1000));
  const final = results[results.length - 1]?.stateOut;
  return final?.published_orders === 3 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
