#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { CLIENTS, analyzeClient, renderReport, type MachineLike, type AnalysisResult } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("two isolated machines — one per client, concurrent…");
const machines = (await Promise.all(
  CLIENTS.map(() => gx.runtime.create({ template: "browser-small" })),
)) as unknown as MachineLike[];

try {
  const results: Record<string, AnalysisResult> = {};
  await Promise.all(CLIENTS.map(async (client, i) => {
    results[client.id] = await analyzeClient(machines[i], client);
  }));
  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  const correct = CLIENTS.every((c) => {
    const r = results[c.id];
    return r && r.rows === c.expected.rows && r.total_in === c.expected.total_in
      && r.total_out === c.expected.total_out && r.closing_balance === c.expected.closing_balance
      && r.reconciles === c.expected.reconciles;
  });
  process.exit(correct ? 0 : 1);
} finally {
  await Promise.all(machines.map((m) => m.kill().catch(() => {})));
}
