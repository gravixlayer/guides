#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, rolloutEpisode, gradeInIsolation, renderReport, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const started = Date.now();

  // fork-identical episode machines: create one, fork the rest from it
  const base = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike & {
    fork(opts: { count: number }): Promise<{ children: Array<{ runtimeId?: string }> }>;
  };
  const machines: RuntimeLike[] = [base];
  const gradersAndEpisodes: RuntimeLike[] = [];
  try {
    if (a.episodes > 1) {
      const response = await base.fork({ count: a.episodes - 1 });
      const infos = response.children.filter((c) => typeof c.runtimeId === "string");
      if (infos.length !== response.children.length) throw new Error(`fork failures: ${JSON.stringify(response.children)}`);
      const children = await Promise.all(infos.map((i) => gx.runtime.connect(i.runtimeId!) as unknown as Promise<RuntimeLike>));
      machines.push(...children);
    }
    console.log(`rolling out ${a.episodes} episodes across ${machines.length} fork-identical environments…`);
    const trajectories = await Promise.all(machines.map((m, i) => rolloutEpisode(m, i)));

    // the grader is a separate machine no policy ever touched — by construction
    const grader = (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
    gradersAndEpisodes.push(grader);
    try {
      console.log("grading in isolation…");
      const rewards = await gradeInIsolation(grader, trajectories);
      console.log("\n" + renderReport(rewards, machines.length, (Date.now() - started) / 1000));
      return rewards.length === a.episodes ? 0 : 1;
    } finally {
      await grader.kill().catch(() => {});
    }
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
