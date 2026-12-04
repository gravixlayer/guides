#!/usr/bin/env tsx
/**
 * RL training environments: rollout, grade, reward — at fleet scale.
 *
 * The architecture that matters: the policy and the grader never share a
 * machine. Episodes roll out in fork-identical environments; grading happens
 * in a separate machine the policy cannot reach, so reward hacking has no
 * physical path. Trajectories come back as training data.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The policy is a
 * deterministic seeded agent so the pipeline verifies without a model key —
 * production swaps in the policy under training.
 *
 *   npm start                        8 episodes, forked, graded in isolation
 *   npm start -- --episodes 16
 *
 * The artifact: per-episode trajectories, rewards, and the separation proof.
 */
export interface Args {
  episodes: number;
}

export function parseArgs(argv: string[]): Args {
  const i = argv.indexOf("--episodes");
  const n = i >= 0 ? Number.parseInt(argv[i + 1], 10) : 8;
  if (!Number.isFinite(n) || n < 1 || n > 64) throw new Error("invalid --episodes (1–64)");
  return { episodes: n };
}

/** The task family: gridworld navigation — 5×5, obstacles, a goal. Honest
 *  enough to produce real trajectories, simple enough to grade exactly. */
export const ENVIRONMENT = `import json, random, sys

# 5x5 grid: (0,0) start, (4,4) goal, obstacles fixed
OBSTACLES = {(1, 1), (2, 3), (3, 1)}
START, GOAL, MAX_STEPS = (0, 0), (4, 4), 20

def step(pos, action):
    dx, dy = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}[action]
    nx, ny = pos[0] + dx, pos[1] + dy
    if 0 <= nx < 5 and 0 <= ny < 5 and (nx, ny) not in OBSTACLES:
        return (nx, ny)
    return pos  # blocked — position unchanged, step still counts

def rollout(seed):
    rng = random.Random(seed)
    pos = START
    traj = [list(pos)]
    for _ in range(MAX_STEPS):
        # the policy under training: greedy toward goal with seeded noise —
        # deterministic per seed, imperfect by design
        moves = []
        if pos[0] < GOAL[0]: moves.append("right")
        if pos[1] < GOAL[1]: moves.append("down")
        if rng.random() < 0.25 or not moves:
            moves = ["up", "down", "left", "right"]
        pos = step(pos, rng.choice(moves))
        traj.append(list(pos))
        if pos == GOAL:
            break
    return {"seed": seed, "trajectory": traj, "final": list(pos), "steps": len(traj) - 1}

episode = int(sys.argv[1])
json.dump(rollout(episode * 137 + 42), open(f"/workspace/rollout/traj-{episode}.json", "w"))
print(f"episode {episode}: rolled out")
`;

/** The grader: reads trajectories, computes rewards. Runs in its OWN machine —
 *  the physical separation is the anti-reward-hacking property. Reward:
 *  +1 goal, otherwise negative distance progress, minus step penalty. */
export const GRADER = `import json, sys, glob
GOAL = [4, 4]
out = []
for path in sorted(glob.glob("/workspace/grading/traj-*.json")):
    data = json.load(open(path))
    reached = data["final"] == GOAL
    dist = abs(data["final"][0] - GOAL[0]) + abs(data["final"][1] - GOAL[1])
    reward = (1.0 if reached else -0.1 * dist) - 0.01 * data["steps"]
    out.append({"seed": data["seed"], "reward": round(reward, 3), "reached": reached, "steps": data["steps"]})
json.dump(out, open("/workspace/grading/rewards.json", "w"))
print(json.dumps({"graded": len(out), "mean_reward": round(sum(r["reward"] for r in out) / len(out), 4) if out else 0}))
`;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface Trajectory { seed: number; trajectory: number[][]; final: number[]; steps: number }
export interface Reward { seed: number; reward: number; reached: boolean; steps: number }

/** Roll out one episode in its machine. */
export async function rolloutEpisode(env: RuntimeLike, episode: number): Promise<Trajectory> {
  await env.runCmd("sh", { args: ["-c", "mkdir -p /workspace/rollout"], timeout: 15 });
  await env.file.write("/workspace/rollout/env.py", ENVIRONMENT);
  const r = await env.runCmd("python3", { args: ["/workspace/rollout/env.py", String(episode)], timeout: 60 });
  if (!r.success) throw new Error(`rollout ${episode} failed: ${r.stderr.slice(-300)}`);
  const traj = await env.runCmd("sh", { args: ["-c", `cat /workspace/rollout/traj-${episode}.json`], timeout: 15 });
  return JSON.parse(traj.stdout) as Trajectory;
}

/** Grade trajectories in the isolated grader machine — the one machine that
 *  never ran a policy. */
export async function gradeInIsolation(grader: RuntimeLike, trajectories: Trajectory[]): Promise<Reward[]> {
  await grader.runCmd("sh", { args: ["-c", "mkdir -p /workspace/grading"], timeout: 15 });
  await grader.file.write("/workspace/grading/grader.py", GRADER);
  for (const t of trajectories) {
    const episode = Math.round((t.seed - 42) / 137);
    await grader.file.write(`/workspace/grading/traj-${episode}.json`, JSON.stringify(t));
  }
  const g = await grader.runCmd("python3", { args: ["/workspace/grading/grader.py"], timeout: 60 });
  if (!g.success) throw new Error(`grading failed: ${g.stderr.slice(-300)}`);
  const out = await grader.runCmd("sh", { args: ["-c", "cat /workspace/grading/rewards.json"], timeout: 15 });
  return JSON.parse(out.stdout) as Reward[];
}

export function renderReport(rewards: Reward[], envCount: number, wallSeconds: number): string {
  const reached = rewards.filter((r) => r.reached).length;
  const mean = rewards.reduce((a, r) => a + r.reward, 0) / rewards.length;
  return [
    `episodes: ${rewards.length} across ${envCount} fork-identical environments`,
    `grader isolation: grading ran in a machine no policy ever touched`,
    `goal reached: ${reached}/${rewards.length}, mean reward ${mean.toFixed(3)}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s — episodes in parallel, grading once`,
  ].join("\n");
}
