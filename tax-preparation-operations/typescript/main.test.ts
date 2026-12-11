import { test } from "node:test";
import assert from "node:assert/strict";
import { TAX_APP, CLIENTS, bracketTax, expectedReturn, returnEntryActions, verifyReturns, renderReport } from "./main.ts";

test("the application is real desktop tax software — validation and computation", () => {
  assert.ok(TAX_APP.includes("tkinter") && !TAX_APP.includes("http"));
  assert.ok(TAX_APP.includes("bracket_tax"), "real progressive computation");
  assert.ok(TAX_APP.includes("rejected: all fields required"));
  assert.ok(TAX_APP.includes("rejected: amounts must be numeric"));
});

test("the bracket computation is honest — verified against manual math", () => {
  assert.equal(bracketTax(10000), 1000); // all in 10% bracket
  assert.equal(bracketTax(50000), Math.round((11925 * 0.10 + (48475 - 11925) * 0.12 + (50000 - 48475) * 0.22) * 100) / 100);
  assert.equal(bracketTax(0), 0);
});

test("expectedReturn is arithmetically exact for the fixture clients", () => {
  const r1 = expectedReturn(CLIENTS[0]);
  assert.equal(r1.income, 88892); // 87400 + 312 + 1180
  assert.equal(r1.tax, 14470.24);
  assert.equal(r1.balance, Math.round((14470.24 - 14200) * 100) / 100); // small amount due
  const r2 = expectedReturn(CLIENTS[1]);
  assert.equal(r2.balance, Math.round((expectedReturn(CLIENTS[1]).tax - 5100) * 100) / 100, "withholding subtracted");
});

test("returnEntryActions enters all five fields then computes", () => {
  const anchors = Object.fromEntries(["taxpayer_id", "wages", "interest", "dividends", "withholding", "compute"].map((k) => [k, [10, 10]]));
  const actions = returnEntryActions(anchors, CLIENTS[0]);
  assert.equal(actions.filter((a) => a.kind === "type").length, 5);
  assert.equal(actions.at(-2)?.kind, "click", "ends on compute");
});

test("verifyReturns demands exact computation per return", () => {
  const good = CLIENTS.map((c) => ({ ...c, ...expectedReturn(c) }));
  assert.equal(verifyReturns(good as unknown as Array<Record<string, unknown>>).exact, true);
  const wrong = CLIENTS.map((c) => ({ ...c, ...expectedReturn(c) }));
  (wrong[1] as { tax: number }).tax += 0.01;
  assert.equal(verifyReturns(wrong as unknown as Array<Record<string, unknown>>).exact, false, "one wrong cent fails");
  assert.equal(verifyReturns(good.slice(0, 2) as unknown as Array<Record<string, unknown>>).exact, false, "a missing return fails");
});

test("renderReport shows refund/due per taxpayer", () => {
  const good = CLIENTS.map((c) => ({ ...c, ...expectedReturn(c) })) as unknown as Array<Record<string, unknown>>;
  const out = renderReport(good, 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("CPA review gate"), out);
  assert.ok(out.includes("TP-10231"), out);
});
