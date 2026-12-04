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
function fakeCreateMachine(log: string[]): () => Promise<RuntimeLike> {
  return async () => {
    const files = new Map<string, string>();
    return {
      runtimeId: `m${log.length}`,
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
          } else {
            const data = JSON.parse(input!);
            out = { published_orders: data.orders.length, published_total: Math.round(data.orders.reduce((a: number, o: any) => a + o.total, 0) * 100) / 100, rejected: data.rejected };
          }
          files.set("/workspace/state/out.json", JSON.stringify(out));
          log.push("step");
          return { success: true, stdout: "step log\n", stderr: "", exitCode: 0 };
        }
        if (joined.startsWith("cat")) {
          return { success: true, stdout: files.get("/workspace/state/out.json") ?? "", stderr: "", exitCode: 0 };
        }
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      },
      async kill() { log.push("kill"); },
    };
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

test("runPipeline threads state through all four steps to the correct final answer", async () => {
  const results = await runPipeline(fakeCreateMachine([]));
  assert.equal(results.length, 4);
  const final = results[3].stateOut;
  // the honest math: ORD-3 rejected (qty 0); published: 60 + 68 + 132 = 260
  assert.equal(final.published_orders, 3);
  assert.equal(final.published_total, 260);
  assert.deepEqual(final.rejected, ["ORD-3"]);
  // enrichment must have happened before validation — totals exist in final input
  assert.equal(results[1].stateOut.orders[0].total, 60);
  assert.equal(results[1].stateOut.orders[3].size, "bulk");
});

test("renderReport surfaces the chain and the final state", () => {
  const results = [
    { step: "ingest", log: "ingested 4 orders", stateOut: {} },
    { step: "publish", log: "published 3 orders", stateOut: { published_orders: 3, published_total: 260, rejected: ["ORD-3"] } },
  ];
  const out = renderReport(results as any, 31.2);
  assert.ok(out.includes("ingest: ingested 4 orders"));
  assert.ok(out.includes("3 orders published totaling $260"));
  assert.ok(out.includes("ORD-3"));
});
