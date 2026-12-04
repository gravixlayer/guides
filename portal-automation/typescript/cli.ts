#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, fileClaim, renderReport, CARRIERS } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const started = Date.now();

  console.log(`creating ${a.portals} portal machines — one per carrier, worked in parallel…`);
  const machines = await Promise.all(
    Array.from({ length: a.portals }, () => gx.runtime.create({ template: "browser-small" }) as unknown as Promise<any>)
  );
  try {
    const claims = await Promise.all(
      machines.map((m, i) => fileClaim(m, CARRIERS[i], 118080 + i).catch((e: unknown) => {
        console.error(`${CARRIERS[i]} failed: ${e instanceof Error ? e.message : e}`);
        return null;
      }))
    );
    const filed = claims.filter((c): c is NonNullable<typeof c> => c !== null);
    console.log("\n" + renderReport(filed, (Date.now() - started) / 1000));
    return filed.length === a.portals ? 0 : 1;
  } finally {
    await Promise.all(machines.map((m) => m.kill().catch(() => {})));
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
