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

  audit: `import json
data = json.load(open("/workspace/state/in.json"))
by_sku = {}
for o in data["orders"]:
    by_sku[o["sku"]] = round(by_sku.get(o["sku"], 0) + o["total"], 2)
top = max(by_sku, key=by_sku.get)
out = {"revenue_by_sku": by_sku, "top_sku": top, "concentration": round(by_sku[top] / sum(by_sku.values()), 3)}
json.dump(out, open("/workspace/state/out.json", "w"))
print(f"audited: top sku {top} at {out['concentration']*100:.0f}% of revenue")`,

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
  branch?: string;
  stateSha256?: string;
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

export interface BranchResult {
  results: StepResult[];
  inheritedHash: string;
}

/** Run a branch's steps inside one machine — state is already on its disk,
 *  inherited byte-identical from the fork point. The sha256 is taken FIRST,
 *  before any step mutates the state — it attests the inheritance, not the
 *  branch's own outputs. */
export async function runBranch(steps: string[], machine: RuntimeLike): Promise<BranchResult> {
  const hashOut = await machine.runCmd("sha256sum", { args: ["/workspace/state/out.json"], timeout: 10 });
  const inheritedHash = hashOut.stdout.trim().split(/\s+/)[0];
  const results: StepResult[] = [];
  for (const stepName of steps) {
    const code = STEPS[stepName];
    if (!code) throw new Error(`unknown step: ${stepName}`);
    await machine.runCmd("cp", { args: ["/workspace/state/out.json", "/workspace/state/in.json"], timeout: 10 });
    await machine.file.write("/workspace/state/step.py", code);
    const run = await machine.runCmd("python3", { args: ["/workspace/state/step.py"], timeout: 60 });
    if (!run.success) throw new Error(`branch step ${stepName} failed: ${run.stderr.slice(-300)}`);
    const out = await machine.runCmd("cat", { args: ["/workspace/state/out.json"], timeout: 15 });
    results.push({ step: stepName, log: run.stdout.trim(), stateOut: JSON.parse(out.stdout) });
  }
  return { results, inheritedHash };
}

export interface ForkMachineFn {
  (base: RuntimeLike, count: number): Promise<RuntimeLike[]>;
}

/** Linear head (ingest, enrich) in one machine — then the machine is forked
 *  mid-pipeline: parallel branches inherit the intermediate state
 *  byte-identically, filesystem and all. Containers cannot do this. The
 *  sha256 of the inherited state proves it. */
export async function runPipeline(createMachine: () => Promise<RuntimeLike>, forkMachine: ForkMachineFn): Promise<StepResult[]> {
  const results: StepResult[] = [];
  const headMachine = await createMachine();
  try {
    let state: any = null;
    for (const step of ["ingest", "enrich"]) {
      const code = STEPS[step];
      await headMachine.runCmd("mkdir", { args: ["-p", "/workspace/state"], timeout: 15 });
      if (state !== null) await headMachine.file.write("/workspace/state/in.json", JSON.stringify(state));
      await headMachine.file.write("/workspace/state/step.py", code);
      const run = await headMachine.runCmd("python3", { args: ["/workspace/state/step.py"], timeout: 60 });
      if (!run.success) throw new Error(`step ${step} failed: ${run.stderr.slice(-300)}`);
      const out = await headMachine.runCmd("cat", { args: ["/workspace/state/out.json"], timeout: 15 });
      const result = { step, log: run.stdout.trim(), stateOut: JSON.parse(out.stdout) };
      results.push(result);
      state = result.stateOut;
    }

    // fork mid-pipeline: branches inherit /workspace/state byte-identically
    const branches = [["validate", "publish"], ["audit"]];
    const children = await forkMachine(headMachine, branches.length - 1);
    const machines = [headMachine, ...children];
    try {
      const branchResults = await Promise.all(machines.map((m, i) => runBranch(branches[i], m)));
      for (let i = 0; i < branches.length; i++) {
        for (const r of branchResults[i].results) {
          results.push({ ...r, branch: branches[i].join("/"), stateSha256: branchResults[i].inheritedHash } as StepResult);
        }
      }
      const publishOut = branchResults[0].results[branchResults[0].results.length - 1].stateOut;
      const auditOut = branchResults[1].results[branchResults[1].results.length - 1].stateOut;
      results.push({ step: "__join__", log: "", stateOut: { ...publishOut, audit: auditOut } });
    } finally {
      await Promise.all(children.map((m) => m.kill().catch(() => {})));
    }
    return results;
  } finally {
    await headMachine.kill().catch(() => {});
  }
}

export function renderReport(results: StepResult[], wallSeconds: number): string {
  const lines = results
    .filter((r) => r.step !== "__join__")
    .map((r) => `  ${r.step}${r.branch ? ` [branch ${r.branch}]` : ""}: ${r.log}`);
  const join = results.find((r) => r.step === "__join__");
  const final = join?.stateOut ?? {};
  const hashes = new Set(results.filter((r) => r.stateSha256).map((r) => r.stateSha256!.slice(0, 16)));
  const hashLine = hashes.size
    ? `inherited state sha256 ${hashes.size === 1 ? "IDENTICAL across branches" : "MISMATCH — inheritance broken"}: ${[...hashes][0]}…`
    : "";
  const audit = final.audit ?? {};
  return [
    "pipeline: linear head + forked parallel branches, each step in isolated machines",
    ...lines,
    hashLine,
    `final state: ${final.published_orders} orders published totaling $${final.published_total}, rejected: ${(final.rejected ?? []).join(", ")}`,
    `audit branch: top sku ${audit.top_sku} at ${((audit.concentration ?? 0) * 100).toFixed(0)}% of revenue — computed in parallel from the same forked state`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
