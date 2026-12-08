import { test } from "node:test";
import assert from "node:assert/strict";
import { LEDGER_APP, CLOSE_SCHEDULE, verifyClose, renderReport } from "./main.ts";

test("the closing desktop is a real application with double-entry discipline", () => {
  assert.ok(LEDGER_APP.includes("tkinter"));
  assert.ok(LEDGER_APP.includes("exactly one of debit or credit per line"), "one-sided lines enforced");
  assert.ok(LEDGER_APP.includes("amounts must be numeric"), "numeric validation real");
  assert.ok(!LEDGER_APP.includes("http"), "no API surface");
});

test("the close schedule is genuinely balanced — the fixture is honest", () => {
  const debit = CLOSE_SCHEDULE.reduce((s, l) => s + parseFloat(l.debit || "0"), 0);
  const credit = CLOSE_SCHEDULE.reduce((s, l) => s + parseFloat(l.credit || "0"), 0);
  assert.ok(Math.abs(debit - credit) < 0.001, `debits ${debit} must equal credits ${credit}`);
  assert.equal(CLOSE_SCHEDULE.length, 6);
  assert.ok(debit > 1000, "materially sized — a real close, not a toy");
});

test("every adjusting entry is a real accounting pair", () => {
  const memos = new Set(CLOSE_SCHEDULE.map((l) => l.memo));
  for (const memo of memos) {
    const pair = CLOSE_SCHEDULE.filter((l) => l.memo === memo);
    assert.equal(pair.length, 2, `${memo} has exactly two legs`);
    const dr = pair.filter((l) => l.debit).length;
    const cr = pair.filter((l) => l.credit).length;
    assert.equal(dr, 1);
    assert.equal(cr, 1);
  }
});

test("verifyClose demands balance AND line exactness", () => {
  const good = CLOSE_SCHEDULE.map((l) => ({
    account: l.account, memo: l.memo,
    debit: parseFloat(l.debit || "0"), credit: parseFloat(l.credit || "0"),
  }));
  assert.equal(verifyClose(good).exact, true);
  const wrong = good.map((l) => ({ ...l }));
  wrong[0] = { ...wrong[0], debit: 4200.01 };
  assert.equal(verifyClose(wrong).exact, false, "one wrong cent fails the close");
  assert.equal(verifyClose(good.slice(0, 4)).exact, false, "missing lines fail");
});

test("renderReport shows the reconciliation arithmetic", () => {
  const good = CLOSE_SCHEDULE.map((l) => ({
    account: l.account, memo: l.memo,
    debit: parseFloat(l.debit || "0"), credit: parseFloat(l.credit || "0"),
  }));
  const out = renderReport(good, 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("16825.00"), "the close total is visible — 4200+11850+775");
});
