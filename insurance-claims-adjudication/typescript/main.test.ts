import { test } from "node:test";
import assert from "node:assert/strict";
import { ADJUDICATION_APP, CLAIMS, adjudicateOf, claimEntryActions, verifyDecisions, renderReport } from "./main.ts";

test("the platform is a real desktop app — the adjudication chain exists", () => {
  assert.ok(ADJUDICATION_APP.includes("tkinter") && !ADJUDICATION_APP.includes("http"));
  assert.ok(ADJUDICATION_APP.includes("loss <= deductible"), "denial logic real");
  assert.ok(ADJUDICATION_APP.includes("net > limit"), "cap logic real");
});

test("the adjudication chain is exact — all four cases", () => {
  assert.deepEqual(adjudicateOf(CLAIMS[0]), { payment: 17500, outcome: "approved" }); // 18500 - 1000
  assert.deepEqual(adjudicateOf(CLAIMS[1]), { payment: 0, outcome: "denied" }); // 950 < 1000
  assert.deepEqual(adjudicateOf(CLAIMS[2]), { payment: 200000, outcome: "partial" }); // net 255000 capped
  assert.deepEqual(adjudicateOf(CLAIMS[3]), { payment: 0, outcome: "denied" }, "boundary: loss exactly at deductible denies");
});

test("claimEntryActions enters five fields then adjudicates", () => {
  const anchors = Object.fromEntries(["claim_id", "policy_no", "loss_amount", "deductible", "coverage_limit", "adjudicate"].map((k) => [k, [10, 10]]));
  const actions = claimEntryActions(anchors, CLAIMS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 5);
  assert.equal(actions.at(-2)?.kind, "click");
});

test("verifyDecisions demands outcome and payment exact per claim", () => {
  const good = CLAIMS.map((c) => ({ ...c, ...adjudicateOf(c) }));
  assert.equal(verifyDecisions(good as unknown as Array<Record<string, unknown>>).exact, true);
  const wrong = CLAIMS.map((c) => ({ ...c, ...adjudicateOf(c) }));
  wrong[0].payment = 17499.99;
  assert.equal(verifyDecisions(wrong as unknown as Array<Record<string, unknown>>).exact, false, "one wrong cent fails");
  const wrongOutcome = CLAIMS.map((c) => ({ ...c, ...adjudicateOf(c) }));
  wrongOutcome[3].outcome = "approved";
  assert.equal(verifyDecisions(wrongOutcome as unknown as Array<Record<string, unknown>>).exact, false, "flipping the boundary fails");
});

test("renderReport shows the adjudication chain", () => {
  const good = CLAIMS.map((c) => ({ ...c, ...adjudicateOf(c) })) as unknown as Array<Record<string, unknown>>;
  const out = renderReport(good, 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("partial — payment $200000.00"), out);
  assert.ok(out.includes("denied"), out);
});
