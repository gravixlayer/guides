#!/usr/bin/env tsx
/**
 * Workflow automation code-steps: sandboxed steps inside a pipeline.
 *
 * The production shape: a workflow engine runs user-defined (often
 * AI-generated) code as pipeline steps. Each step must be isolated — it is
 * untrusted code — and state flows between steps as files. This guide runs
 * a four-step order-processing pipeline: ingest → enrich → validate → publish,
 * each step in its own machine, state carried through the chain.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

/** The pipeline definition: each step is untrusted-shaped python that reads
 *  the previous step's output from /workspace/state and writes its own. The steps are
 *  deterministic fixtures; production swaps in generated code — the sandboxing
 *  contract is identical. */
export const STEPS: Record<string, string> = {
  ingest: `import json
orders = [
  {"id": "ORD-1", "sku": "widget", "qty": 5, "unit_price": 12.0},
  {"id": "ORD-2", "sku": "gadget", "qty": 2, "unit_price": 34.0},
  {"id": "ORD-3", "sku": "doohickey", "qty": 0, "unit_price": 56.0},
  {"id": "ORD-4", "sku": "widget", "qty": 11, "unit_price": 12.0},
]
json.dump({"orders": orders}, open("/workspace/state/out.json", "w"))
print(f"ingested {len(orders)} orders")`,

  enrich: `import json
data = json.load(open("/workspace/state/in.json"))
for o in data["orders"]:
    o["total"] = round(o["qty"] * o["unit_price"], 2)
    o["size"] = "bulk" if o["qty"] >= 10 else "standard"
json.dump(data, open("/workspace/state/out.json", "w"))
print(f"enriched {len(data['orders'])} orders")`,

  validate: `import json
data = json.load(open("/workspace/state/in.json"))
valid = [o for o in data["orders"] if o["qty"] > 0]
rejected = [o["id"] for o in data["orders"] if o["qty"] <= 0]
out = {"orders": valid, "rejected": rejected}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"validated: {len(valid)} pass, {len(rejected)} rejected")`,

  publish: `import json
data = json.load(open("/workspace/state/in.json"))
total = round(sum(o["total"] for o in data["orders"]), 2)
out = {"published_orders": len(data["orders"]), "published_total": total, "rejected": data["rejected"]}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"published {out['published_orders']} orders totaling {total}")`,
};

export const PIPELINE = ["ingest", "enrich", "validate", "publish"];

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface StepResult {
  step: string;
  log: string;
  stateOut: any;
}

/** Run one pipeline step in its own isolated machine. The step receives the
 *  previous step's state as /workspace/state/in.json and must produce /workspace/state/out.json.
 *  Isolation is the contract: untrusted code never shares a machine with
 *  another step. */
export async function runStep(stepName: string, stateIn: any, createMachine: () => Promise<RuntimeLike>): Promise<StepResult> {
  const code = STEPS[stepName];
  if (!code) throw new Error(`unknown step: ${stepName}`);
  const machine = await createMachine();
  try {
    await machine.runCmd("mkdir", { args: ["-p", "/workspace/state"], timeout: 15 });
    await machine.file.write("/workspace/state/step.py", code);
    if (stateIn !== null) {
      await machine.file.write("/workspace/state/in.json", JSON.stringify(stateIn));
    } else {
      // ingest has no input — but the step contract expects the file absent, not empty
      await machine.runCmd("rm", { args: ["-f", "/workspace/state/in.json"], timeout: 10 });
    }
    const run = await machine.runCmd("python3", { args: ["/workspace/state/step.py"], timeout: 60 });
    if (!run.success) throw new Error(`step ${stepName} failed: ${run.stderr.slice(-300)}`);
    const out = await machine.runCmd("cat", { args: ["/workspace/state/out.json"], timeout: 15 });
    return { step: stepName, log: run.stdout.trim(), stateOut: JSON.parse(out.stdout) };
  } finally {
    await machine.kill().catch(() => {});
  }
}

/** Run the whole pipeline, threading state through isolated steps. */
export async function runPipeline(createMachine: () => Promise<RuntimeLike>): Promise<StepResult[]> {
  const results: StepResult[] = [];
  let state: any = null;
  for (const step of PIPELINE) {
    const result = await runStep(step, state, createMachine);
    results.push(result);
    state = result.stateOut;
  }
  return results;
}

export function renderReport(results: StepResult[], wallSeconds: number): string {
  const lines = results.map((r) => `  ${r.step}: ${r.log}`);
  const final = results[results.length - 1]?.stateOut ?? {};
  return [
    `pipeline: ${results.length} steps, each in its own isolated machine`,
    ...lines,
    `final state: ${final.published_orders} orders published totaling $${final.published_total}, rejected: ${(final.rejected ?? []).join(", ")}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
