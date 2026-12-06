#!/usr/bin/env tsx
/** Executable entrypoint — the thinnest possible shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, prepareDataset, laneAnalysis, renderLaneLedger, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const started = Date.now();
  const base = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike & {
    fork(opts: { count: number }): Promise<{ children: Array<{ runtimeId?: string }> }>;
  };
  const lanes: RuntimeLike[] = [base];
  try {
    console.log(`generating ${a.rows.toLocaleString()} rows inside one machine — once…`);
    const { meta, datasetBytes } = await prepareDataset(base, a.rows);
    console.log("forking analysis lanes — byte-identical dataset copies…");
    const dimensions = ["region", "month", "region+month"];
    if (dimensions.length > 1) {
      const response = await base.fork({ count: dimensions.length - 1 });
      const infos = response.children.filter((c) => typeof c.runtimeId === "string");
      if (infos.length !== response.children.length) throw new Error(`fork failures: ${JSON.stringify(response.children)}`);
      const children = await Promise.all(infos.map((i) => gx.runtime.connect(i.runtimeId!) as unknown as Promise<RuntimeLike>));
      lanes.push(...children);
    }
    const reports = await Promise.all(lanes.map((lane, i) => laneAnalysis(lane, dimensions[i])));
    console.log("\n" + renderLaneLedger(meta, datasetBytes, reports, (Date.now() - started) / 1000));
    const hashes = new Set(reports.map((r) => r.datasetSha256));
    return hashes.size === 1 && reports.length === dimensions.length ? 0 : 1;
  } finally {
    await Promise.all(lanes.map((l) => l.kill().catch(() => {})));
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
