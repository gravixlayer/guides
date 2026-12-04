#!/usr/bin/env tsx
/** Executable entrypoint — the thinnest possible shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, analyze, renderLedger, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const sandbox = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
  try {
    console.log(`generating ${a.rows.toLocaleString()} rows inside the machine…`);
    const r = await analyze(sandbox, a.rows);
    console.log("\n" + renderLedger(r));
    console.log("\nreport excerpt:", JSON.stringify(r.report).slice(0, 240));
    return 0;
  } finally {
    await sandbox.kill().catch(() => {});
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
