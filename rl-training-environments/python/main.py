#!/usr/bin/env python3
"""RL training environments: rollout, grade, reward — at fleet scale.

The policy and the grader never share a machine. Episodes roll out in
fork-identical environments; grading happens in a separate machine the
policy cannot reach — reward hacking has no physical path.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                    8 episodes, forked, graded in isolation
"""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor

ENVIRONMENT = '''import json, random, sys

OBSTACLES = {(1, 1), (2, 3), (3, 1)}
START, GOAL, MAX_STEPS = (0, 0), (4, 4), 20

def step(pos, action):
    dx, dy = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}[action]
    nx, ny = pos[0] + dx, pos[1] + dy
    if 0 <= nx < 5 and 0 <= ny < 5 and (nx, ny) not in OBSTACLES:
        return (nx, ny)
    return pos

def rollout(seed):
    rng = random.Random(seed)
    pos = START
    traj = [list(pos)]
    for _ in range(MAX_STEPS):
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
'''

GRADER = '''import json, sys, glob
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
'''


def parse_args(argv):
    n = 8
    if "--episodes" in argv:
        n = int(argv[argv.index("--episodes") + 1])
    if not 1 <= n <= 64:
        raise ValueError("invalid --episodes (1-64)")
    return {"episodes": n}


def rollout_episode(env, episode):
    env.run_command("sh", args=["-c", "mkdir -p /workspace/rollout"], timeout=15)
    env.file.write("/workspace/rollout/env.py", ENVIRONMENT)
    r = env.run_command("python3", args=["/workspace/rollout/env.py", str(episode)], timeout=60)
    if not r.success:
        raise RuntimeError(f"rollout {episode} failed: {r.stderr[-300:]}")
    traj = env.run_command("sh", args=["-c", f"cat /workspace/rollout/traj-{episode}.json"], timeout=15)
    return json.loads(traj.stdout)


def grade_in_isolation(grader, trajectories):
    grader.run_command("sh", args=["-c", "mkdir -p /workspace/grading"], timeout=15)
    grader.file.write("/workspace/grading/grader.py", GRADER)
    for t in trajectories:
        episode = round((t["seed"] - 42) / 137)
        grader.file.write(f"/workspace/grading/traj-{episode}.json", json.dumps(t))
    g = grader.run_command("python3", args=["/workspace/grading/grader.py"], timeout=60)
    if not g.success:
        raise RuntimeError(f"grading failed: {g.stderr[-300:]}")
    out = grader.run_command("sh", args=["-c", "cat /workspace/grading/rewards.json"], timeout=15)
    return json.loads(out.stdout)


def render_report(rewards, env_count, wall_seconds):
    reached = sum(1 for r in rewards if r["reached"])
    mean = sum(r["reward"] for r in rewards) / len(rewards)
    return "\n".join([
        f"episodes: {len(rewards)} across {env_count} fork-identical environments",
        "grader isolation: grading ran in a machine no policy ever touched",
        f"goal reached: {reached}/{len(rewards)}, mean reward {mean:.3f}",
        f"wall-clock: {wall_seconds:.1f}s — episodes in parallel, grading once",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    gx = gravixlayer.GravixLayer()
    started = time.time()

    base = gx.runtime.create(template="base-small")
    machines = [base]
    try:
        if args["episodes"] > 1:
            resp = gx.runtime.fork(base.runtime_id, count=args["episodes"] - 1)
            children = []
            for child in resp.children:
                if getattr(child, "_client", None) is None:
                    child._client = gx.runtime.client
                children.append(child)
            machines.extend(children)
        print(f"rolling out {args['episodes']} episodes across {len(machines)} fork-identical environments…")
        with ThreadPoolExecutor(max_workers=len(machines)) as pool:
            trajectories = list(pool.map(lambda mi: rollout_episode(mi[0], mi[1]), zip(machines, range(len(machines)))))

        grader = gx.runtime.create(template="base-small")
        try:
            print("grading in isolation…")
            rewards = grade_in_isolation(grader, trajectories)
            print("\n" + render_report(rewards, len(machines), time.time() - started))
            return 0 if len(rewards) == args["episodes"] else 1
        finally:
            try:
                grader.kill()
            except Exception:
                pass
    finally:
        for m in machines:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
