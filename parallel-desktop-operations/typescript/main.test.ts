import { test } from "node:test";
import assert from "node:assert/strict";
import { ORDER_APP, ORDERS, slices, orderEntryActions, verifyUnion, renderReport } from "./main.ts";

test("the application is a real desktop app — validation is real", () => {
  assert.ok(ORDER_APP.includes("tkinter") && !ORDER_APP.includes("http"));
  assert.ok(ORDER_APP.includes("rejected: all fields required"));
  assert.ok(ORDER_APP.includes("quantity must be numeric"));
  assert.ok(ORDER_APP.includes("app_was_running"), "the inheritance marker exists");
});

test("slices are disjoint and cover all nine orders exactly", () => {
  const s = slices();
  assert.equal(s.length, 3);
  assert.deepEqual(s.flat().map((o) => o.order_id), ORDERS.map((o) => o.order_id), "union covers everything");
  const ids = s.flat().map((o) => o.order_id);
  assert.equal(new Set(ids).size, 9, "no overlap between slices");
});

test("orderEntryActions types four fields then saves", () => {
  const anchors = Object.fromEntries(["order_id", "customer", "sku", "quantity", "save"].map((k) => [k, [10, 10]]));
  const actions = orderEntryActions(anchors, ORDERS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 4);
  const typed = actions.filter((a) => a.kind === "type").map((a) => a.key?.text);
  assert.deepEqual(typed, ["ORD-1001", "Acme Industrial", "SKU-2201", "14"]);
});

test("verifyUnion demands all nine exact — gaps, duplicates, wrong fields all fail", () => {
  const good = slices().map((s) => s.map((o) => ({ ...o })));
  assert.equal(verifyUnion(good).exact, true);
  const missing = [good[0], good[1]];
  assert.equal(verifyUnion(missing).exact, false, "a missing slice fails");
  const wrong = slices().map((s) => s.map((o) => ({ ...o })));
  wrong[2][2] = { ...wrong[2][2], quantity: "12" };
  assert.equal(verifyUnion(wrong).exact, false, "one wrong quantity fails");
  const dupe = slices().map((s) => s.map((o) => ({ ...o })));
  dupe[0].push({ ...ORDERS[0] });
  assert.equal(verifyUnion(dupe).exact, false, "a duplicate entry fails");
});

test("renderReport states the economics — fork vs cold", () => {
  const out = renderReport(slices().map((s) => s.map((o) => ({ ...o }))), 4.2, 15.8, 30.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("fork-to-first-entry 4.2s vs cold preparation 15.8s"), out);
});
