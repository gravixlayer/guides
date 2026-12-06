import { test } from "node:test";
import assert from "node:assert/strict";
import { STEPS, PIPELINE, runStep, runPipeline, renderReport, type RuntimeLike, type CmdResult } from "./main.ts";

test("pipeline defines four ordered steps with real code", () => {
  assert.deepEqual(PIPELINE, ["ingest", "enrich", "validate", "publish"]);
  for (const step of PIPELINE) {
    assert.ok(STEPS[step].length > 50, `${step} must have real code`);
    assert.ok(STEPS[step].includes("/workspace/state/out.json"), `${step} must write its output state`);
  }
  // every step after ingest reads its input state
  for (const step of PIPELINE.slice(1)) {
    assert.ok(STEPS[step].includes("/workspace/state/in.json"), `${step} must read input state`);
  }
});

/** Faithful fake: actually executes the state-passing contract in JS — the
 *  step code is python, but the fake mirrors its exact data behavior so the
 *  test validates the threading logic, not a fantasy. */
function fakeMachineBody(log: string[], files: Map<string, string>, rid: string): RuntimeLike {
  const machine = {
      runtimeId: rid,
      __files: files,
      file: { async write(p: string, c: string) { files.set(p, c); } },
      async runCmd(cmd: string, opts: { args?: string[] }): Promise<CmdResult> {
        const joined = [cmd, ...(opts.args ?? [])].join(" ");
        if (joined.includes("step.py")) {
          // mirror the exact data contract of the fixture steps
          const input = files.get("/workspace/state/in.json");
          let out: any;
          if (files.get("/workspace/state/step.py") === STEPS.ingest) {
            out = { orders: [
              { id: "ORD-1", sku: "widget", qty: 5, unit_price: 12.0 },
              { id: "ORD-2", sku: "gadget", qty: 2, unit_price: 34.0 },
              { id: "ORD-3", sku: "doohickey", qty: 0, unit_price: 56.0 },
              { id: "ORD-4", sku: "widget", qty: 11, unit_price: 12.0 },
            ]};
          } else if (files.get("/workspace/state/step.py") === STEPS.enrich) {
            const data = JSON.parse(input!);
            for (const o of data.orders) { o.total = Math.round(o.qty * o.unit_price * 100) / 100; o.size = o.qty >= 10 ? "bulk" : "standard"; }
            out = data;
          } else if (files.get("/workspace/state/step.py") === STEPS.validate) {
            const data = JSON.parse(input!);
            out = { orders: data.orders.filter((o: any) => o.qty > 0), rejected: data.orders.filter((o: any) => o.qty <= 0).map((o: any) => o.id) };
          } else if (files.get("/workspace/state/step.py") === STEPS.audit) {
            const data = JSON.parse(input!);
            const bySku: Record<string, number> = {};
            for (const o of data.orders) bySku[o.sku] = Math.round(((bySku[o.sku] ?? 0) + o.total) * 100) / 100;
            const top = Object.keys(bySku).sort((a, b) => bySku[b] - bySku[a])[0];
            out = { revenue_by_sku: bySku, top_sku: top, concentration: Math.round((bySku[top] / Object.values(bySku).reduce((a, b) => a + b, 0)) * 1000) / 1000 };
          } else {
            const data = JSON.parse(input!);
            out = { published_orders: data.orders.length, published_total: Math.round(data.orders.reduce((a: number, o: any) => a + o.total, 0) * 100) / 100, rejected: data.rejected };
          }
          files.set("/workspace/state/out.json", JSON.stringify(out));
          log.push("step");
          return { success: true, stdout: "step log\n", stderr: "", exitCode: 0 };
        }
        if (joined.startsWith("cp")) {
          const parts = joined.split(/\s+/);
          const content = files.get(parts[1]);
          if (content !== undefined) files.set(parts[2], content);
          return { success: true, stdout: "", stderr: "", exitCode: 0 };
        }
        if (joined.startsWith("sha256sum")) {
          // deterministic content-addressed stand-in: same bytes in, same hash out
          const content = files.get(joined.split(/\s+/)[1]) ?? "";
          let h = 0;
          for (let i = 0; i < content.length; i++) h = (h * 31 + content.charCodeAt(i)) >>> 0;
          return { success: true, stdout: `${h.toString(16).padStart(8, "0")}deadbeef  ${joined.split(/\s+/)[1]}`, stderr: "", exitCode: 0 };
        }
        if (joined.startsWith("cat")) {
          return { success: true, stdout: files.get("/workspace/state/out.json") ?? "", stderr: "", exitCode: 0 };
        }
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      },
      async kill() { log.push("kill"); },
  };
  return machine as unknown as RuntimeLike;
}

function fakeCreateMachine(log: string[]): () => Promise<RuntimeLike> {
  return async () => fakeMachineBody(log, new Map<string, string>(), `m${log.length}`);
}

/** Faithful fork: the child machine's filesystem is a byte-identical copy of
 *  the parent's at fork time — exactly what the platform primitive guarantees. */
function fakeFork(log: string[]) {
  return async (base: RuntimeLike, count: number): Promise<RuntimeLike[]> => {
    const parentFiles = (base as any).__files as Map<string, string>;
    const children: RuntimeLike[] = [];
    for (let i = 0; i < count; i++) {
      const copied = new Map<string, string>();
      for (const [k, v] of parentFiles) copied.set(k, v);
      children.push(fakeMachineBody(log, copied, `${base.runtimeId}-fork${i}`));
    }
    log.push("fork");
    return children;
  };
}

test("runStep writes input state and returns parsed output", async () => {
  const log: string[] = [];
  const result = await runStep("enrich", { orders: [{ id: "X", qty: 2, unit_price: 10 }] }, fakeCreateMachine(log));
  assert.equal(result.step, "enrich");
  assert.ok(Array.isArray(result.stateOut.orders));
});

test("runStep rejects unknown steps", async () => {
  await assert.rejects(() => runStep("bogus", null, fakeCreateMachine([])), /unknown step/);
});

test("runPipeline: linear head then forked parallel branches to correct joined answer", async () => {
  const log: string[] = [];
  const results = await runPipeline(fakeCreateMachine(log), fakeFork(log));
  // head steps + validate+publish + audit + join
  const steps = results.map((r) => r.step);
  assert.deepEqual(steps.slice(0, 2), ["ingest", "enrich"]);
  assert.ok(steps.includes("validate") && steps.includes("publish") && steps.includes("audit"));
  const join = results.find((r) => r.step === "__join__");
  assert.ok(join, "join step must exist");
  // the honest math: ORD-3 rejected (qty 0); published: 60 + 68 + 132 = 260
  assert.equal(join!.stateOut.published_orders, 3);
  assert.equal(join!.stateOut.published_total, 260);
  assert.deepEqual(join!.stateOut.rejected, ["ORD-3"]);
  // the audit branch computed from the same intermediate state: widget 60+132=192 of 260 ≈ 0.738
  assert.equal(join!.stateOut.audit.top_sku, "widget");
  assert.ok(Math.abs(join!.stateOut.audit.concentration - 0.738) < 0.01);
  // fork happened — the branches did not provision fresh machines for state
  assert.ok(log.includes("fork"));
});

test("runPipeline: inherited state hash is byte-identical across fork branches", async () => {
  const log: string[] = [];
  const results = await runPipeline(fakeCreateMachine(log), fakeFork(log));
  const branchHashes = new Set(results.filter((r) => r.stateSha256).map((r) => r.stateSha256));
  // fork copies byte-identically, so the attestation hash must agree across branches
  assert.equal(branchHashes.size, 1, `inheritance proof must be a single hash, got ${[...branchHashes]}`);
});

test("renderReport surfaces the chain and the final state", () => {
  const results = [
    { step: "ingest", log: "ingested 4 orders", stateOut: {} },
    { step: "publish", log: "published 3 orders", stateOut: {}, branch: "validate/publish", stateSha256: "abcdef12" },
    { step: "audit", log: "audited", stateOut: {}, branch: "audit", stateSha256: "abcdef12" },
    { step: "__join__", log: "", stateOut: { published_orders: 3, published_total: 260, rejected: ["ORD-3"], audit: { top_sku: "widget", concentration: 0.738 } } },
  ];
  const out = renderReport(results as any, 31.2);
  assert.ok(out.includes("ingest: ingested 4 orders"));
  assert.ok(out.includes("3 orders published totaling $260"));
  assert.ok(out.includes("ORD-3"));
  assert.ok(out.includes("IDENTICAL across branches"));
  assert.ok(out.includes("widget"));
});

