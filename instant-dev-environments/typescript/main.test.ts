import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, median, renderTable, run, type ClientLike, type RuntimeLike } from "./main.ts";

function fakeRuntime(log: string[], id: string): RuntimeLike {
  return {
    runtimeId: id,
    file: { async write() { log.push(`${id}:write`); } },
    async runCmd(_cmd: string, opts: { args?: string[] }) {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("curl")) { log.push(`${id}:probe`); return { success: true, stdout: "ready\n", stderr: "", exitCode: 0 }; }
      log.push(`${id}:cmd`);
      return { success: true, stdout: "done\n", stderr: "", exitCode: 0 };
    },
    async kill() { log.push(`${id}:kill`); },
  };
}

function fakeClient(log: string[]): ClientLike & { created: string[] } {
  const created: string[] = [];
  return {
    created,
    async create(opts) {
      const id = `rt-${created.length}`;
      created.push(opts?.snapshot ? `warm:${opts.snapshot}` : "cold");
      return fakeRuntime(log, id);
    },
    async createSnapshot(id, name) { log.push(`snapshot:${id}:${name}`); },
    async deleteSnapshot(name) { log.push(`delete-snapshot:${name}`); },
  };
}

test("parseArgs validates iterations", () => {
  assert.equal(parseArgs([]).iterations, 3);
  assert.equal(parseArgs(["--iterations", "5"]).iterations, 5);
  assert.throws(() => parseArgs(["--iterations", "0"]), /invalid/);
  assert.throws(() => parseArgs(["--iterations", "21"]), /invalid/);
});

test("median picks the middle of sorted samples", () => {
  assert.equal(median([3000, 1000, 2000]), 2000);
  assert.equal(median([1000]), 1000);
});

test("renderTable reports both medians and the speedup", () => {
  const out = renderTable([30000, 32000, 31000], [3000, 2000, 4000]);
  assert.ok(out.includes("median 31.0s"));
  assert.ok(out.includes("median 3.0s"));
  assert.ok(out.includes("10.3x"));
});

test("run: bakes once, measures both paths, kills everything, deletes the snapshot", async () => {
  const log: string[] = [];
  const client = fakeClient(log);
  const { cold, warm } = await run(client, { iterations: 2 });
  assert.equal(cold.length, 2);
  assert.equal(warm.length, 2);
  assert.equal(log.filter((l) => l.startsWith("snapshot:")).length, 1, "exactly one bake");
  assert.equal(log.filter((l) => l.includes(":kill")).length, 5, "baker + 2 cold + 2 warm all destroyed");
  assert.ok(log.some((l) => l.startsWith("delete-snapshot:")), "snapshot deleted");
  assert.equal(client.created.filter((c) => c === "cold").length, 3, "baker plus two cold measurements boot cold");
  assert.equal(client.created.filter((c) => c.startsWith("warm:")).length, 2);
});

test("run: snapshot is deleted even when a measurement throws", async () => {
  const log: string[] = [];
  const client = fakeClient(log);
  const origCreate = client.create;
  let calls = 0;
  client.create = async (opts) => {
    calls++;
    if (calls === 2 && !opts?.snapshot) throw new Error("platform hiccup");
    return origCreate(opts);
  };
  await assert.rejects(() => run(client, { iterations: 1 }), /platform hiccup/);
  assert.ok(log.some((l) => l.startsWith("delete-snapshot:")), "snapshot cleanup survives failure");
});
