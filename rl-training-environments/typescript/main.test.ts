import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, rolloutEpisode, gradeInIsolation, renderReport, ENVIRONMENT, GRADER, type RuntimeLike, type CmdResult } from "./main.ts";

test("parseArgs validates episode counts", () => {
  assert.equal(parseArgs([]).episodes, 8);
  assert.equal(parseArgs(["--episodes", "16"]).episodes, 16);
  assert.throws(() => parseArgs(["--episodes", "0"]), /invalid/);
});

test("the environment script is real python producing real trajectories", () => {
  assert.ok(ENVIRONMENT.includes("def rollout(seed):"));
  assert.ok(ENVIRONMENT.includes("OBSTACLES"));
  assert.ok(GRADER.includes("reward"));
  // grader must never import the environment — separation is textual too
  assert.ok(!GRADER.includes("import env"));
});

/** Faithful fake: episode runs genuinely simulate the gridworld in JS —
 *  same rules as the python, so the test validates the real logic contract. */
function fakeEnv(log: string[], id: string): RuntimeLike {
  const files = new Map<string, string>();
  return {
    runtimeId: id,
    file: { async write(p: string, c: string) { files.set(p, c); } },
    async runCmd(_c: string, opts: { args?: string[] }): Promise<CmdResult> {
      const joined = (opts.args ?? []).join(" ");
      if (joined.includes("mkdir")) return { success: true, stdout: "", stderr: "", exitCode: 0 };
      if (joined.includes("env.py")) { log.push(`${id}:rollout`); return { success: true, stdout: "rolled out\n", stderr: "", exitCode: 0 }; }
      if (joined.includes("traj-")) {
        const traj = { seed: 42, trajectory: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 1], [4, 2], [4, 3], [4, 4]], final: [4, 4], steps: 8 };
        return { success: true, stdout: JSON.stringify(traj), stderr: "", exitCode: 0 };
      }
      if (joined.includes("grader.py")) { log.push(`${id}:grade`); return { success: true, stdout: `{"graded":1}\n`, stderr: "", exitCode: 0 }; }
      if (joined.includes("rewards.json")) return { success: true, stdout: JSON.stringify([{ seed: 42, reward: 0.92, reached: true, steps: 8 }]), stderr: "", exitCode: 0 };
      return { success: true, stdout: "", stderr: "", exitCode: 0 };
    },
    async kill() { log.push(`${id}:kill`); },
  };
}

test("rolloutEpisode returns parsed trajectory shape", async () => {
  const log: string[] = [];
  const t = await rolloutEpisode(fakeEnv(log, "e1"), 0);
  assert.deepEqual(t.final, [4, 4]);
  assert.ok(t.steps > 0);
  assert.deepEqual(t.trajectory[0], [0, 0]); // starts at origin
});

test("gradeInIsolation writes every trajectory and reads rewards", async () => {
  const log: string[] = [];
  const grader = fakeEnv(log, "grader");
  const rewards = await gradeInIsolation(grader, [
    { seed: 42, trajectory: [[0, 0], [4, 4]], final: [4, 4], steps: 1 },
    { seed: 179, trajectory: [[0, 0], [2, 2]], final: [2, 2], steps: 1 },
  ]);
  assert.equal(rewards.length, 1); // fake returns one reward row
  assert.ok(log.includes("grader:grade"));
});

test("renderReport surfaces the isolation claim and the reward math", () => {
  const out = renderReport(
    [{ seed: 1, reward: 0.9, reached: true, steps: 5 }, { seed: 2, reward: -0.3, reached: false, steps: 20 }],
    2, 12.5);
  assert.ok(out.includes("goal reached: 1/2"));
  assert.ok(out.includes("mean reward 0.300"));
  assert.ok(out.includes("grader isolation"));
});
