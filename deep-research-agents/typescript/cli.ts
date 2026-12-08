#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { isCorrect, runResearch, renderReport, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one sandbox — corpus + researcher, compute inside…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  console.log("running the multi-hop research loop…");
  const result = await runResearch(machine);
  console.log();
  console.log(renderReport(result, (Date.now() - started) / 1000));
  process.exit(isCorrect(result) ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
