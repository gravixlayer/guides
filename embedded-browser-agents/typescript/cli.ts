#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { USERS, runUserAgent, renderReport, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log(`spinning up ${USERS.length} embedded agent sessions — one machine per user…`);
const machines = (await Promise.all(
  USERS.map(() => gx.runtime.create({ template: "browser-small" })),
)) as unknown as MachineLike[];

try {
  const results = await Promise.all(
    machines.map((m, i) => runUserAgent(m, USERS[i], "")),
  );
  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  process.exit(results.every((r) => r.isolationCorrect) ? 0 : 1);
} finally {
  await Promise.all(machines.map((m) => m.kill().catch(() => {})));
}
