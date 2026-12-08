#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  PORTAL, PORTAL_PORT, VENDORS, EXPECTED, collectVendor, renderReport, type MachineLike, type CollectedInvoice,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — three vendor portal fixtures, one browser…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/portal.py", PORTAL);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/paperworks/login`], timeout: 60 });
  if (!ready.success) throw new Error("portal fixture never became ready");

  const collected: CollectedInvoice[] = [];
  console.log("collecting month-end invoices across vendors…");
  for (const vendor of VENDORS) {
    const batch = await collectVendor(machine, vendor);
    collected.push(...batch);
    console.log(`  ${vendor.id}: ${batch.length} invoices`);
  }

  console.log();
  console.log(renderReport(collected, (Date.now() - started) / 1000));
  const sum = collected.reduce((a, c) => a + (isFinite(c.total) ? c.total : 0), 0);
  const correct = collected.length === EXPECTED.invoiceCount && Math.abs(sum - EXPECTED.total) < 0.01;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
