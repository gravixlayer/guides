#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { runPipeline, renderReport, type RuntimeLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();
  const started = Date.now();

  const createMachine = async () => (await gx.runtime.create({ template: "base-small" })) as unknown as RuntimeLike;
  // the verified fork contract: fork returns infos; connect binds live handles
  const forkMachine = async (base: RuntimeLike, count: number): Promise<RuntimeLike[]> => {
    const response = await (base as unknown as { fork(o: { count: number }): Promise<{ children: Array<{ runtimeId?: string }> }> }).fork({ count });
    const infos = response.children.filter((c) => typeof c.runtimeId === "string");
    if (infos.length !== response.children.length) throw new Error(`fork failures: ${JSON.stringify(response.children)}`);
    return Promise.all(infos.map((i) => gx.runtime.connect(i.runtimeId!) as unknown as Promise<RuntimeLike>));
  };
  console.log("running the pipeline — linear head, then forked parallel branches…");
  const results = await runPipeline(createMachine, forkMachine);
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
