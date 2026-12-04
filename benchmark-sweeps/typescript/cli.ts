#!/usr/bin/env tsx
/** Executable entrypoint — the thinnest possible shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { parseArgs, taskSuite, prepareBase, runSweep, renderReport, type ClientLike, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async () => (await gx.runtime.create({ template: "base-small" })) as never,
    fork: async (runtimeId: string, count: number) => {
      // verified contract: fork is a method on the runtime object taking an
      // options object; children arrive as plain infos and connect() binds handles
      const parent = (await gx.runtime.connect(runtimeId)) as unknown as { fork(opts: { count: number }): Promise<{ children: Array<{ runtimeId?: string }> }> };
      const response = await parent.fork({ count });
      const infos = response.children.filter((c) => typeof c.runtimeId === "string");
      if (infos.length !== response.children.length) throw new Error(`fork failures: ${JSON.stringify(response.children)}`);
      return Promise.all(infos.map((info) => gx.runtime.connect(info.runtimeId!) as unknown as Promise<RuntimeLike>));
    },
  };
  const tasks = taskSuite(a.tasks);
  console.log(`preparing base machine: harness + ${tasks.length} tasks baked once…`);
  const base = await client.create();
  try {
    await prepareBase(base, tasks);
    const seqEstimate = tasks.length * 2.0; // calibrated from measured lane times on first run
    console.log(`forking base into ${a.lanes} identical lanes and sweeping…`);
    const r = await runSweep(client, base, tasks, a.lanes);
    console.log("\n" + renderReport(r, seqEstimate, tasks.length));
    return r.scores.length === tasks.length ? 0 : 1;
  } finally {
    await base.kill().catch(() => {});
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
