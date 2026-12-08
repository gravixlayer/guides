#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { TASKS, runCodingTask, renderReport, type MachineLike, type TaskResult } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log(`${TASKS.length} concurrent coding-agent tasks — one sandbox each…`);
const machines = (await Promise.all(
  TASKS.map(() => gx.runtime.create({ template: "browser-small" })),
)) as unknown as MachineLike[];

try {
  const results: Record<string, TaskResult> = {};
  await Promise.all(TASKS.map(async (task, i) => {
    results[task.id] = await runCodingTask(machines[i], task);
  }));
  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  const correct = TASKS.every((t) => {
    const r = results[t.id];
    return r && r.artifact === t.artifact && r.lines === t.lines && r.self_test === true;
  });
  process.exit(correct ? 0 : 1);
} finally {
  await Promise.all(machines.map((m) => m.kill().catch(() => {})));
}
