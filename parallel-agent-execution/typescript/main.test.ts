import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, partition, shardManifest, renderTable, run, type ClientLike, type RuntimeLike } from "./main.ts";

function fakeRuntime(execLog: string[], id: string, forkBehavior?: "fail"): RuntimeLike {
  return {
    runtimeId: id,
    file: {
      async write(path: string, _content: string) {
        execLog.push(`${id}:write:${path.split("/").pop()}`);
      },
    },
    async runCmd(_cmd: string, opts: { args?: string[] }) {
      const paths = (opts.args ?? []).filter((a) => a.includes("shard-"));
      execLog.push(`${id}:exec:${paths.length}shards`);
      return {
        success: true,
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({ processed: paths.length, lines: paths.length * 400, checksums: paths.map((p) => p.slice(-9)) }),
      };
    },
    async fork(opts?: { count?: number }) {
      execLog.push(`${id}:fork:${opts?.count}`);
      if (forkBehavior === "fail") return { children: [{ error: "quota", code: "FORK_FAILED" }] };
      return { children: Array.from({ length: opts?.count ?? 0 }, (_, i) => ({ runtimeId: `${id}-fork${i}` })) };
    },
    async kill() {
      execLog.push(`${id}:kill`);
    },
  };
}

function fakeClient(execLog: string[], forkBehavior?: "fail"): ClientLike {
  return {
    create: async () => fakeRuntime(execLog, "parent", forkBehavior),
    connect: async (id) => {
      execLog.push(`connect:${id}`);
      return fakeRuntime(execLog, id);
    },
  };
}

test("parseArgs defaults", () => {
  const a = parseArgs([]);
  assert.equal(a.shards, 10);
  assert.deepEqual(a.fanout, [1, 2, 5, 10]);
  assert.equal(a.rounds, 50000);
});

test("parseArgs rejects invalid fanout", () => {
  assert.throws(() => parseArgs(["--fanout", "0"]), /invalid --fanout/);
  assert.throws(() => parseArgs(["--fanout", "11"]), /invalid --fanout/);
});

test("partition is balanced, deterministic, lossless", () => {
  assert.deepEqual(partition(8, 3), [[0, 3, 6], [1, 4, 7], [2, 5]]);
  assert.deepEqual(partition(8, 1), [[0, 1, 2, 3, 4, 5, 6, 7]]);
  const flat = partition(8, 8).flat();
  assert.equal(flat.length, 8);
  assert.deepEqual([...new Set(flat)].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test("shardManifest generates the requested count with content", () => {
  const files = shardManifest(4);
  assert.equal(Object.keys(files).length, 4);
  assert.ok(files["shard-0.log"].split("\n").length > 100);
});

test("run: single worker processes everything on the parent alone", async () => {
  const log: string[] = [];
  const rows = await run(fakeClient(log), { shards: 4, fanout: [1], rounds: 1 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].workers, 1);
  assert.equal(rows[0].shardsProcessed, 4);
  assert.equal(rows[0].lines, 4 * 400);
  assert.ok(!log.some((l) => l.includes(":fork:")), "no fork at fan-out 1");
  assert.ok(log.includes("parent:kill"), "parent always destroyed");
});

test("run: fan-out forks once, connects every child, distributes losslessly, kills all", async () => {
  const log: string[] = [];
  const rows = await run(fakeClient(log), { shards: 8, fanout: [4], rounds: 1 });
  assert.equal(rows[0].workers, 4);
  assert.equal(rows[0].shardsProcessed, 8);
  assert.ok(log.includes("parent:fork:3"), "one fork call requesting 3 children");
  assert.equal(log.filter((l) => l.startsWith("connect:")).length, 3, "every child connected");
  assert.equal(log.filter((l) => l.includes(":exec:")).length, 4, "one execution per worker");
  assert.equal(log.filter((l) => l.includes(":kill")).length, 4, "parent plus 3 children destroyed");
});

test("run: fork failure throws and still destroys the parent", async () => {
  const log: string[] = [];
  await assert.rejects(() => run(fakeClient(log, "fail"), { shards: 8, fanout: [2], rounds: 1 }), /forks failed/);
  assert.ok(log.includes("parent:kill"), "parent destroyed even on fork failure");
});

test("run: skips configurations with more workers than shards", async () => {
  const log: string[] = [];
  const rows = await run(fakeClient(log), { shards: 2, fanout: [1, 8], rounds: 1 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].workers, 1);
});

test("renderTable produces the scaling table with speedup column", () => {
  const table = renderTable([
    { workers: 1, wallMs: 8000, shardsProcessed: 8, lines: 3200 },
    { workers: 4, wallMs: 2500, shardsProcessed: 8, lines: 3200 },
  ]);
  assert.ok(table.includes("1.00x"));
  assert.ok(table.includes("3.20x"));
  assert.ok(table.split("\n").length === 4);
});

test("run: a failed kill is reported, not swallowed, and other kills still happen", async () => {
  const log: string[] = [];
  const client: ClientLike = {
    create: async () => fakeRuntime(log, "parent"),
    connect: async (id) => {
      const rt = fakeRuntime(log, id);
      if (id.endsWith("fork0")) rt.kill = async () => { throw new Error("kill transport error"); };
      return rt;
    },
  };
  const errors: string[] = [];
  const orig = console.error;
  console.error = (m?: unknown) => errors.push(String(m));
  try {
    await run(client, { shards: 4, fanout: [2], rounds: 1 });
  } finally {
    console.error = orig;
  }
  assert.ok(errors.some((e) => e.includes("cleanup failure") && e.includes("kill transport error")), "kill failure surfaced");
  assert.ok(log.includes("parent:kill"), "parent kill still attempted after child failure");
});
