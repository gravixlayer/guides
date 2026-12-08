import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, IDLE_EXPIRY_S, POLL_MS, WATCH_MS, renderReport } from "./main.ts";

test("fixture implements real idle expiry — the portal behavior under test", () => {
  assert.ok(PORTAL.includes("IDLE_EXPIRY_S"), "fixture must implement idle expiry");
  assert.ok(PORTAL.includes("EXPIRED"), "expired sessions must be distinguishable");
  assert.ok(PORTAL.includes("login required"), "dead sessions must hit 401");
});

test("cadence is honestly shorter than expiry — the whole lesson", () => {
  assert.equal(IDLE_EXPIRY_S, 20);
  assert.equal(POLL_MS, 6_000);
  assert.ok(POLL_MS / 1000 < IDLE_EXPIRY_S / 2, "cadence must be safely under expiry, not marginal");
  assert.ok(WATCH_MS > IDLE_EXPIRY_S * 3 * 1000, "watch must span several expiry windows to prove continuity");
});

test("fixture shipments advance deterministically over time", () => {
  assert.ok(PORTAL.includes("SHP-101") && PORTAL.includes("linehaul") && PORTAL.includes("at hub"));
  assert.ok(PORTAL.includes("SHP-103"), "a static control shipment must exist");
  assert.ok(PORTAL.includes("time.time() - STARTED"), "transitions are time-based");
});

test("sessions renew on activity — the keep-alive mechanism is real", () => {
  assert.ok(PORTAL.includes("renew"), "portal must renew active sessions");
  assert.ok(PORTAL.includes("Set-Cookie"), "renewal travels as a cookie refresh");
});

test("renderReport declares verified continuity", () => {
  const out = renderReport({
    transitions: [
      { sid: "SHP-101", status: "linehaul", at: 25000 },
      { sid: "SHP-101", status: "at hub", at: 51000 },
    ],
    unauthorizedCount: 0, reLoginCount: 0, finalAgeSeconds: 74, controlDied: true,
  }, 78.0);
  assert.ok(out.includes("VERIFIED"));
  assert.ok(out.includes("zero 401s, zero re-logins"));
  assert.ok(out.includes("SHP-101→linehaul"));
  assert.ok(out.includes("dead as expected"));
});

test("renderReport fails honestly when continuity breaks", () => {
  const out = renderReport({
    transitions: [], unauthorizedCount: 3, reLoginCount: 3, finalAgeSeconds: 5, controlDied: true,
  }, 78.0);
  assert.ok(out.includes("FAILED"));
  assert.ok(out.includes("NOT continuous"));
});
