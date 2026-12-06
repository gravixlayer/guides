#!/usr/bin/env tsx
/** Executable entrypoint — the thinnest possible shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, runFleet, runSequential, renderReport, type ClientLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async () => (await gx.runtime.create({ template: "base-small" })) as never,
    connect: async (runtimeId: string) => (await gx.runtime.connect(runtimeId)) as never,
  };
  console.log(`sequential baseline: ${a.tickets} tickets, one machine at a time…`);
  const seq = await runSequential(client, a.tickets);
  console.log(`fleet run: ${a.tickets} tickets, all machines in parallel…`);
  const fleet = await runFleet(client, a.tickets);
  console.log("\n" + renderReport(seq, fleet));
  return seq.every((r) => r.testsPassed) && fleet.every((r) => r.testsPassed) ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
