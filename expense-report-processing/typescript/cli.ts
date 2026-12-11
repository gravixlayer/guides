#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { PORTAL, REPORTS, renderReport, verifyLedger } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const PORT = 8471;
const started = Date.now();
const gx = new GravixLayer();

interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<{ stdout: string }>;
  browser: {
    open(opts: { headless: boolean }): Promise<{ browserId: string }>;
    navigate(id: string, url: string): Promise<unknown>;
    fill(id: string, selector: unknown, opts: { text: string }): Promise<unknown>;
    click(id: string, selector: unknown): Promise<unknown>;
    evaluate(id: string, expr: string): Promise<unknown>;
    close(id: string): Promise<unknown>;
  };
  kill(): Promise<unknown>;
}

const css = (s: string) => ({ by: "css" as const, value: s });

const unwrap = (r: unknown): unknown => (r as { value?: unknown })?.value ?? r;

async function waitFor(machine: MachineLike, browserId: string, expr: string, pred: (v: unknown) => boolean, timeoutMs: number, label: string) {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      last = unwrap(await machine.browser.evaluate(browserId, expr));
      if (pred(last)) return;
    } catch { /* navigation in flight */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${label}: never observed expected state (last: ${JSON.stringify(last)})`);
}

console.log("one sandboxed machine — the expense portal and the batch…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/tmp/exp_portal.py", PORTAL);
  await machine.runCmd("sh", { args: ["-c", "cd /tmp && nohup python3 exp_portal.py > portal.log 2>&1 & sleep 2; echo up"], timeout: 30 });
  const ready = await machine.runCmd("sh", { args: ["-c", `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:${PORT}/ 2>/dev/null || echo 000`], timeout: 15 });
  if (!ready.stdout.includes("30")) throw new Error("portal fixture never became ready");

  const token = (await machine.runCmd("sh", { args: ["-c", "cat /tmp/exp/token"], timeout: 10 })).stdout.trim();

  console.log(`submitting ${REPORTS.length} itemized reports — multi-line forms, GL validation…`);
  const { browserId } = await machine.browser.open({ headless: true });
  try {
    for (const report of REPORTS) {
      await machine.browser.navigate(browserId, `http://127.0.0.1:${PORT}/report?token=${token}`);
      await waitFor(machine, browserId, "!!document.getElementById('report-id')", (v) => v === true, 10_000, "report form");
      await machine.browser.fill(browserId, css("#report-id"), { text: report.report_id });
      for (let i = 0; i < report.lines.length; i++) {
        const line = report.lines[i];
        await machine.browser.evaluate(browserId,
          `document.getElementById("cat${i}").value = "${line.category}"`);
        await machine.browser.fill(browserId, css(`#amt${i}`), { text: line.amount });
        await machine.browser.fill(browserId, css(`#memo${i}`), { text: line.memo });
      }
      await machine.browser.click(browserId, css("#submit-btn"));
      await waitFor(machine, browserId, "document.body.textContent",
        (v) => String(v).includes("ACCEPTED") || String(v).includes("REJECTED"), 10_000, `${report.report_id} response`);
      const outcome = String(unwrap(await machine.browser.evaluate(browserId, "document.body.textContent")) ?? "");
      const accepted = outcome.includes("ACCEPTED") || JSON.stringify(outcome).includes("ACCEPTED");
      console.log(`  ${accepted ? "accepted" : "REJECTED"}: ${report.report_id} (${report.lines.length} lines)`);
    }
  } finally {
    await machine.browser.close(browserId).catch(() => {});
  }

  const ledgerRaw = (await machine.runCmd("sh", { args: ["-c", "cat /tmp/exp/ledger.json 2>/dev/null"], timeout: 10 })).stdout.trim();
  const ledger = ledgerRaw ? JSON.parse(ledgerRaw) : { reports: [] };
  console.log();
  console.log(renderReport(ledger.reports, (Date.now() - started) / 1000));
  process.exit(verifyLedger(ledger.reports).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
