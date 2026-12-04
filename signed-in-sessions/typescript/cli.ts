#!/usr/bin/env tsx
/** Executable entrypoint — thin shim over the tested library. */
import { GravixLayer } from "gravixlayer";
import { startPortal, signInAndCaptureToken, workerAccessesAccount, renderReport, WORKER_COUNT, type MachineLike } from "./main.js";

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const gx = new GravixLayer();
  const started = Date.now();

  const createMachine = async () => (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

  console.log("starting the portal and the primary machine…");
  const primary = await createMachine();
  const workers: MachineLike[] = [];
  try {
    await startPortal(primary);
    console.log("signing in once — the only authentication event…");
    const token = await signInAndCaptureToken(primary);

    console.log(`fanning out ${WORKER_COUNT} worker sessions — zero additional logins…`);
    for (let i = 0; i < WORKER_COUNT; i++) workers.push(await createMachine());
    const portalHost = (primary as any).ipAddress || (primary as any).ip_address || "127.0.0.1";
    const results = await Promise.all(workers.map((w) => workerAccessesAccount(w, token, portalHost)));

    console.log("\n" + renderReport(token, results, (Date.now() - started) / 1000));
    return results.every((r) => r.user === "ops@example.com") ? 0 : 1;
  } finally {
    await Promise.all([primary, ...workers].map((m) => m.kill().catch(() => {})));
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
