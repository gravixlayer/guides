import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, taskSuite, shardTasks, renderReport, runSweep, hashEnvironment, type ClientLike, type RuntimeLike, type CmdResult } from "./main.ts";

test("parseArgs validates tasks and lanes", () => {
  assert.deepEqual(parseArgs([]), { tasks: 12, lanes: 4 });
  assert.deepEqual(parseArgs(["--tasks", "24", "--lanes", "6"]), { tasks: 24, lanes: 6 });
  assert.throws(() => parseArgs(["--tasks", "0"]), /invalid --tasks/);
  assert.throws(() => parseArgs(["--lanes", "99"]), /invalid --lanes/);
});

test("taskSuite is deterministic with correct answers", () => {
  const tasks = taskSuite(5);
  assert.equal(tasks.length, 5);
  for (const t of tasks) {
    const [a, op, b, , c] = t.prompt.split(" ");
    assert.equal(Number(a) * Number(b) + Number(c), t.answer);
  }
  assert.deepEqual(taskSuite(3), taskSuite(3)); // reproducible across calls
});

test("shardTasks round-robin is deterministic and lossless", () => {
  const shards = shardTasks([1, 2, 3, 4, 5, 6, 7], 3);
  assert.deepEqual(shards, [[1, 4, 7], [2, 5], [3, 6]]);
  assert.equal(shards.flat().length, 7);
  assert.equal(shardTasks([1], 5).length, 1); // never more lanes than tasks
});

test("hashEnvironment is order-independent and content-sensitive", () => {
  assert.equal(hashEnvironment(["b", "a"]), hashEnvironment(["a", "b"]));
  assert.notEqual(hashEnvironment(["a"]), hashEnvironment(["b"]));
});

function fakeLane(log: string[], id: string, hash: string): RuntimeLike {
  return {
    runtimeId: id,
    file: { async write() { log.push(`${id}:write`); } },
    async runCmd(_c: string, opts: { args?: string[] }): Promise<CmdResult> {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("sha256sum")) return { success: true, stdout: `${hash}\n`, stderr: "", exitCode: 0 };
      if (joined.includes("solver.py")) { log.push(`${id}:solve`); return { success: true, stdout: "", stderr: "", exitCode: 0 }; }
      if (joined.includes("scorer.py")) { log.push(`${id}:score`); return { success: true, stdout: "", stderr: "", exitCode: 0 }; }
      if (joined.includes("scores.json")) return { success: true, stdout: JSON.stringify([{ id: "t", score: 1 }]), stderr: "", exitCode: 0 };
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async kill() { log.push(`${id}:kill`); },
  };
}

test("runSweep: lanes forked, all destroyed, hashes collected per lane", async () => {
  const log: string[] = [];
  const base = fakeLane(log, "base", "aaaa1111");
  const client: ClientLike = {
    create: async () => fakeLane(log, "created", "bbbb2222"),
    fork: async (_id: string, count: number) => Array.from({ length: count }, (_, i) => fakeLane(log, `fork-${i}`, "aaaa1111")),
  };
  const r = await runSweep(client, base, taskSuite(4), 2);
  assert.equal(r.scores.length, 2); // one scored task per lane in the fake
  assert.deepEqual([...new Set(r.envHashes)], ["aaaa1111"]); // identical — attribution
  assert.ok(log.filter((l) => l.endsWith(":kill")).length >= 2);
});

test("renderReport flags attribution honestly", () => {
  const good = renderReport({ scores: [{ id: "t", score: 1 }], envHashes: ["x", "x"], wallSeconds: 4 }, 8, 1);
  assert.ok(good.includes("IDENTICAL — attribution holds"));
  const bad = renderReport({ scores: [{ id: "t", score: 1 }], envHashes: ["x", "y"], wallSeconds: 4 }, 8, 1);
  assert.ok(bad.includes("ATTRIBUTION BROKEN"));
});
