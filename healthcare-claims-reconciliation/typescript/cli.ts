#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer, type Runtime } from "gravixlayer";
import { signInAndExportStorage, reconcileWithImportedStorage, renderReport, EXPECTED, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

const createMachine = async (): Promise<MachineLike> =>
  (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

console.log("phase 1 — sign in once, export the durable auth state…");
const primary = await createMachine();
let storageState: any;
try {
  storageState = await signInAndExportStorage(primary);
  console.log(`  signed in; portable auth state exported (${(storageState.cookies?.length ?? 0)} cookies)`);
} finally {
  // the sign-in machine dies here — the profile must survive its death
  await primary.kill().catch(() => {});
  console.log("  sign-in machine destroyed — the profile must survive without it");
}

console.log("phase 2 — fresh machine, imported auth state, reconcile with zero logins…");
const worker = await createMachine();
try {
  const rec = await reconcileWithImportedStorage(worker, storageState);
  console.log();
  console.log(renderReport(rec, (Date.now() - started) / 1000));
  const correct =
    rec.finalized.join(",") === EXPECTED.finalizedClaims.join(",") &&
    Math.abs(rec.paidTotal - EXPECTED.paidTotal) < 0.01 &&
    rec.eobFiles.length === EXPECTED.finalizedClaims.length;
  process.exit(correct ? 0 : 1);
} finally {
  await worker.kill().catch(() => {});
}
