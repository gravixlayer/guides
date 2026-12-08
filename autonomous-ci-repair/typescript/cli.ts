#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { runRepair, renderReport, isCorrect, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one sandbox — failing repo, repair loop inside…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  console.log("running the repair loop…");
  const { repair, baselineRed } = await runRepair(machine);
  console.log();
  console.log(renderReport(repair, baselineRed, (Date.now() - started) / 1000));
  process.exit(isCorrect(repair, baselineRed) ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
