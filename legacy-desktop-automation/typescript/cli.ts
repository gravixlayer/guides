#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { proveInputInjection, captureVisualEvidence, renderReport, type MachineLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer() as any;
  const started = Date.now();

  console.log("creating the desktop machine…");
  const machine = (await gx.runtime.create({ template: "base-small" })) as unknown as MachineLike;
  try {
    console.log("enabling the display and proving physical input injection…");
    const proof = await proveInputInjection(gx.display ?? gx.runtime.display, machine);
    console.log("capturing visual evidence…");
    const visual = await captureVisualEvidence(gx.display ?? gx.runtime.display, machine);
    console.log("\n" + renderReport(proof, visual, (Date.now() - started) / 1000));
    return proof.matches && visual.differs ? 0 : 1;
  } finally {
    await machine.kill().catch(() => {});
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
