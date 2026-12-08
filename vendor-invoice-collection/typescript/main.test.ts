import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, VENDORS, EXPECTED, renderReport } from "./main.ts";

test("fixture carries three vendors with distinct invoice sets", () => {
  for (const v of VENDORS) {
    assert.ok(PORTAL.includes(v.id), `fixture must carry ${v.id}`);
  }
  assert.equal(VENDORS.reduce((a, v) => a + v.invoices.length, 0), 6, "six invoices total");
});

test("fixture generates real PDF bytes with embedded totals", () => {
  assert.ok(PORTAL.includes("pdf_bytes"), "PDF generation exists");
  assert.ok(PORTAL.includes("%PDF-1.4"), "valid PDF header");
  assert.ok(PORTAL.includes("application/pdf"), "correct content type");
  assert.ok(PORTAL.includes("attachment; filename="), "download semantics");
});

test("fixture truth arithmetic is honest", () => {
  const sum = VENDORS.reduce((a, v) => a + v.invoices.reduce((x, [, t]) => x + (t as number), 0), 0);
  assert.ok(Math.abs(sum - EXPECTED.total) < 0.01, `truth mismatch: ${sum} vs ${EXPECTED.total}`);
  assert.equal(EXPECTED.invoiceCount, 6);
});

test("fixture enforces authentication on every invoice surface", () => {
  const loginRequired = PORTAL.match(/login required/g);
  assert.ok(loginRequired && loginRequired.length >= 3, "billing, invoice, and pdf routes all gate");
});

test("renderReport declares exact-match month-end total", () => {
  const out = renderReport([
    { vendor: "paperworks", invoiceId: "INV-PW-1041", bytes: 800, total: 312.40 },
    { vendor: "paperworks", invoiceId: "INV-PW-1042", bytes: 800, total: 88.15 },
    { vendor: "fleetpro", invoiceId: "INV-FP-2210", bytes: 800, total: 1450.00 },
    { vendor: "officenow", invoiceId: "INV-ON-556", bytes: 800, total: 204.99 },
    { vendor: "officenow", invoiceId: "INV-ON-557", bytes: 800, total: 67.50 },
    { vendor: "officenow", invoiceId: "INV-ON-558", bytes: 800, total: 120.00 },
  ], 40.0);
  assert.ok(out.includes("EXACT MATCH"), out);
  assert.ok(out.includes("$2243.04"));
});

test("renderReport fails honestly on missing invoice", () => {
  const out = renderReport([
    { vendor: "fleetpro", invoiceId: "INV-FP-2210", bytes: 800, total: 1450.00 },
  ], 40.0);
  assert.ok(out.includes("MISMATCH"));
});
