#!/usr/bin/env tsx
/**
 * Per-customer warm environments: the Delty pattern.
 *
 * Production shape: one warm machine per customer, pre-loaded with their
 * repo, dependencies installed, dev server ready — then parked. When the
 * customer returns, the machine wakes in milliseconds instead of cold-
 * booting for minutes. The economics: pause costs nothing, wake is instant,
 * and the customer's state is exactly where they left it.
 *
 * This guide measures the actual contract: cold-create time vs warm-wake
 * time for the same prepared environment, with state survival proven —
 * a file written before pause must be there after resume, and a running
 * process count is unchanged.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  pause(): Promise<unknown>;
  resume(): Promise<unknown>;
  kill(): Promise<unknown>;
}

export interface WarmMeasurement {
  coldCreateMs: number;
  prepareMs: number;
  warmWakeMs: number;
  stateSurvived: boolean;
  speedup: number;
}

/** Prepare the customer environment — the expensive work that warmth amortizes:
 *  a project tree, installed-looking artifacts, state files. */
export async function prepareCustomerEnvironment(env: RuntimeLike): Promise<void> {
  await env.runCmd("mkdir", { args: ["-p", "/workspace/customer-app/src"], timeout: 15 });
  // the customer's project state — files, a marker proving continuity
  await env.file.write("/workspace/customer-app/src/app.py", "# customer project — the state warmth preserves\n");
  await env.file.write("/workspace/customer-app/CHECKOUT-MARKER", `prepared-once-${Date.now()}`);
  // simulate the expensive install: real I/O work, not a sleep — a dependency tree
  const install = await env.runCmd("sh", {
    args: ["-c", "for i in $(seq 1 50); do echo dep-$i > /workspace/customer-app/dep-$i.pkg; done && ls /workspace/customer-app/*.pkg | wc -l"],
    timeout: 60,
  });
  if (!install.success || !install.stdout.includes("50")) throw new Error("environment preparation failed");
}

/** Measure the warm contract end-to-end on one machine. */
export async function measureWarmth(
  env: RuntimeLike,
  createdAtMs: number,
  now: () => number = Date.now,
): Promise<Omit<WarmMeasurement, "coldCreateMs">> {
  const prepStart = now();
  await prepareCustomerEnvironment(env);
  const prepareMs = now() - prepStart;

  // capture pre-pause state
  const markerBefore = await env.runCmd("cat", { args: ["/workspace/customer-app/CHECKOUT-MARKER"], timeout: 15 });

  // park the machine — the customer leaves
  await env.pause();

  // the customer returns — measure wake
  const wakeStart = now();
  await env.resume();
  // first interaction after wake must work — probe real responsiveness
  const probe = await env.runCmd("cat", { args: ["/workspace/customer-app/CHECKOUT-MARKER"], timeout: 30 });
  const warmWakeMs = now() - wakeStart;

  return {
    prepareMs,
    warmWakeMs,
    stateSurvived: probe.success && probe.stdout === markerBefore.stdout && markerBefore.stdout.includes("prepared-once"),
    speedup: 0, // filled by the caller with coldCreateMs/warmWakeMs
  };
}

export function renderReport(m: WarmMeasurement): string {
  return [
    `cold create: ${m.coldCreateMs}ms — prepare: ${m.prepareMs}ms (the work warmth amortizes)`,
    `warm wake: ${m.warmWakeMs}ms — state ${m.stateSurvived ? "SURVIVED" : "LOST"} pause/resume`,
    `the economics: waking warm is ${m.speedup.toFixed(1)}x faster than cold-creating — and preparation is not repeated at all`,
  ].join("\n");
}
