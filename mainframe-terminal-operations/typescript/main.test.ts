import { test } from "node:test";
import assert from "node:assert/strict";
import { TERMINAL_APP, POLICIES, policyEntryActions, expectedTotal, verifyStore, renderReport } from "./main.ts";

test("the terminal is a real green-screen — keyboard-driven, no mouse widgets", () => {
  assert.ok(TERMINAL_APP.includes("tkinter") && !TERMINAL_APP.includes("http"));
  assert.ok(TERMINAL_APP.includes("PENT"), "transaction-driven");
  assert.ok(!TERMINAL_APP.includes("tk.Button"), "no buttons — the screen is the interface");
  assert.ok(TERMINAL_APP.includes("on_enter") && TERMINAL_APP.includes("on_tab"), "keyboard protocol real");
});

test("menu input is forced to the transaction line — the click-position trap is handled", () => {
  assert.ok(TERMINAL_APP.includes('screen.mark_set("insert", tk.END)'), "insert forced to end");
});

test("policyEntryActions is the authentic 3270 shape — txn, positional fields, commit", () => {
  const actions = policyEntryActions([100, 100], POLICIES[0]);
  const kinds = actions.map((a) => a.kind);
  // types PENT, presses Return, then types values with Tab between, ends with Return
  const typeTexts = actions.filter((a) => a.kind === "type").map((a) => (a.key as { text: string }).text);
  assert.equal(typeTexts[0], "PENT", "transaction first");
  assert.deepEqual(typeTexts.slice(1), ["PL-77341", "Harrow Manufacturing", "12480.00"]);
  const presses = actions.filter((a) => a.kind === "press").map((a) => a.key);
  assert.ok(presses.includes("Tab"), "Tab advances fields");
  assert.equal(presses.filter((p) => p === "Return").length, 2, "Enter presents, Enter commits");
  assert.equal(kinds.at(-2), "press", "ends with the commit");
});

test("the batch total is honest arithmetic", () => {
  assert.equal(expectedTotal(), 60220.75); // 12480.00 + 8920.50 + 23150.25 + 15670.00
});

test("verifyStore demands every policy exact", () => {
  const good = { entered: POLICIES.map((p) => ({ ...p })) };
  assert.equal(verifyStore(good).exact, true);
  assert.equal(verifyStore({ entered: good.entered.slice(0, 3) }).exact, false, "a missing policy fails");
  const wrong = { entered: POLICIES.map((p) => ({ ...p })) };
  wrong.entered[0].premium = "12480.01";
  assert.equal(verifyStore(wrong).exact, false, "one wrong cent fails");
});

test("renderReport tells the terminal story", () => {
  const out = renderReport({ entered: POLICIES.map((p) => ({ ...p })) }, 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("green screen"), out);
  assert.ok(out.includes("60220.75"), out);
});
