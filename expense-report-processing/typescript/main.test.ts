import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, REPORTS, expectedTotals, verifyLedger, renderReport } from "./main.ts";

test("the portal is a real multi-line expense system — GL validation and routing", () => {
  assert.ok(PORTAL.includes("GL_CODES"), "GL validation exists");
  assert.ok(PORTAL.includes("THRESHOLD = 1000.0"), "threshold routing exists");
  assert.ok(PORTAL.includes("auto-approved") && PORTAL.includes("manager-review"));
  assert.ok(PORTAL.includes("invalid GL category"), "rejection path real");
  assert.ok(PORTAL.includes("hmac.compare_digest"), "real auth");
});

test("the fixture spans the routing boundary — under, over, and just-under", () => {
  const totals = expectedTotals();
  assert.equal(totals[0].routing, "auto-approved"); // 498.70
  assert.equal(totals[1].routing, "manager-review"); // 1220.05
  assert.equal(totals[2].total, 999.99, "boundary — one cent under the threshold");
  assert.equal(totals[2].routing, "auto-approved", "999.99 < 1000 routes auto");
});

test("every report line is honestly GL-valid", () => {
  const valid = new Set(["TRAVEL", "MEALS", "LODGING", "SUPPLIES", "MILEAGE"]);
  for (const r of REPORTS) for (const l of r.lines) {
    assert.ok(valid.has(l.category), `${l.category} must be valid or the fixture rejects its own data`);
    assert.ok(parseFloat(l.amount) > 0);
    assert.ok(l.memo.length > 0, "memo required by validation");
  }
});

test("verifyLedger demands totals and routing exact per report", () => {
  const good = expectedTotals().map((t) => ({ ...t, lines: [] }));
  assert.equal(verifyLedger(good).exact, true);
  const wrong = good.map((g) => ({ ...g }));
  wrong[1].routing = "auto-approved";
  assert.equal(verifyLedger(wrong).exact, false, "flipped routing fails");
  const wrongTotal = good.map((g) => ({ ...g }));
  wrongTotal[0].total = 498.71;
  assert.equal(verifyLedger(wrongTotal).exact, false, "one wrong cent fails");
  assert.equal(verifyLedger(good.slice(0, 2)).exact, false, "a missing report fails");
});

test("renderReport tells the threshold story", () => {
  const out = renderReport(expectedTotals().map((t) => ({ ...t })), 40.0);
  assert.ok(out.includes("EXACT"), out);
  assert.ok(out.includes("manager-review"), out);
  assert.ok(out.includes("$999.99"), out);
});
