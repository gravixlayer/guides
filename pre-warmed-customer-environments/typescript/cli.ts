#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { measureWarmResume, renderReport, isCorrect, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — prepare, pause, resume, verify warmth…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  console.log("preparing the customer environment — the expensive cold path…");
  const result = await measureWarmResume(machine);
  console.log();
  console.log(renderReport(result, (Date.now() - started) / 1000));
  const correct = isCorrect(result);
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
