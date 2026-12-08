import { test } from "node:test";
import assert from "node:assert/strict";
import { PORTAL, USERS, renderReport } from "./main.ts";

test("fixture carries three users with distinct account data", () => {
  for (const u of USERS) {
    assert.ok(PORTAL.includes(u.email), `fixture must carry ${u.email}`);
  }
  const plans = new Set(USERS.map((u) => u.plan));
  assert.equal(plans.size, 3, "users must have distinct plans — isolation is testable");
});

test("fixture enforces per-user authentication", () => {
  assert.ok(PORTAL.includes("login required"), "unauthenticated access rejected");
  assert.ok(PORTAL.includes("bad credentials"), "wrong passwords rejected");
  assert.ok(PORTAL.includes("hmac"), "sessions are signed");
});

test("user fixture truth is internally consistent", () => {
  assert.equal(USERS.length, 3);
  assert.equal(USERS[0].plan, "growth");
  assert.equal(USERS[2].mrr, "2100");
});

test("renderReport declares exact isolation", () => {
  const out = renderReport(USERS.map((u) => ({
    user: u.email, plan: u.plan, seats: u.seats, mrr: u.mrr,
    liveView: "https://live.example/x", isolationCorrect: true,
  })), 25.0);
  assert.ok(out.includes("EXACT"));
  assert.ok(out.includes("3/3 sessions"));
  assert.ok(!out.includes("ISOLATION VIOLATION"));
});

test("renderReport fails loudly on isolation violation", () => {
  const out = renderReport([{
    user: "maya@example.com", plan: "scale", seats: "40", mrr: "2100",
    liveView: "", isolationCorrect: false,
  }], 25.0);
  assert.ok(out.includes("ISOLATION VIOLATION"));
  assert.ok(out.includes("FAILED"));
});
