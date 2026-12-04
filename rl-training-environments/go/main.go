// RL training environments: rollout, grade, reward — at fleet scale.
// Policy and grader never share a machine. Same guide as typescript/ and python/.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
)

const environmentScript = `import json, random, sys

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
`

const graderScript = `import json, sys, glob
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
`

func parseArgs(argv []string) (int, error) {
	n := 8
	for i, a := range argv {
		if a == "--episodes" && i+1 < len(argv) {
			fmt.Sscanf(argv[i+1], "%d", &n)
		}
	}
	if n < 1 || n > 64 {
		return 0, fmt.Errorf("invalid --episodes (1-64)")
	}
	return n, nil
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type trajectory struct {
	Seed       int     `json:"seed"`
	Trajectory [][]int `json:"trajectory"`
	Final      []int   `json:"final"`
	Steps      int     `json:"steps"`
}

type reward struct {
	Seed    int     `json:"seed"`
	Reward  float64 `json:"reward"`
	Reached bool    `json:"reached"`
	Steps   int     `json:"steps"`
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

func rolloutEpisode(m machine, episode int) (trajectory, error) {
	if _, err := m.runCmd("sh", []string{"-c", "mkdir -p /workspace/rollout"}, 15); err != nil {
		return trajectory{}, err
	}
	if err := m.writeFile("/workspace/rollout/env.py", environmentScript); err != nil {
		return trajectory{}, err
	}
	r, err := m.runCmd("python3", []string{"/workspace/rollout/env.py", fmt.Sprint(episode)}, 60)
	if err != nil {
		return trajectory{}, err
	}
	if !r.success {
		return trajectory{}, fmt.Errorf("rollout %d failed: %s", episode, tail(r.stderr, 300))
	}
	traj, err := m.runCmd("sh", []string{"-c", fmt.Sprintf("cat /workspace/rollout/traj-%d.json", episode)}, 15)
	if err != nil {
		return trajectory{}, err
	}
	var t trajectory
	if err := json.Unmarshal([]byte(traj.stdout), &t); err != nil {
		return trajectory{}, fmt.Errorf("trajectory unreadable: %w", err)
	}
	return t, nil
}

func gradeInIsolation(grader machine, trajectories []trajectory) ([]reward, error) {
	if _, err := grader.runCmd("sh", []string{"-c", "mkdir -p /workspace/grading"}, 15); err != nil {
		return nil, err
	}
	if err := grader.writeFile("/workspace/grading/grader.py", graderScript); err != nil {
		return nil, err
	}
	for _, t := range trajectories {
		episode := (t.Seed - 42) / 137
		if (t.Seed-42)%137 >= 68 {
			episode++
		}
		body, err := json.Marshal(t)
		if err != nil {
			return nil, err
		}
		if err := grader.writeFile(fmt.Sprintf("/workspace/grading/traj-%d.json", episode), string(body)); err != nil {
			return nil, err
		}
	}
	g, err := grader.runCmd("python3", []string{"/workspace/grading/grader.py"}, 60)
	if err != nil {
		return nil, err
	}
	if !g.success {
		return nil, fmt.Errorf("grading failed: %s", tail(g.stderr, 300))
	}
	out, err := grader.runCmd("sh", []string{"-c", "cat /workspace/grading/rewards.json"}, 15)
	if err != nil {
		return nil, err
	}
	var rewards []reward
	if err := json.Unmarshal([]byte(out.stdout), &rewards); err != nil {
		return nil, fmt.Errorf("rewards unreadable: %w", err)
	}
	return rewards, nil
}

func renderReport(rewards []reward, envCount int, wallSeconds float64) string {
	reached := 0
	sum := 0.0
	for _, r := range rewards {
		sum += r.Reward
		if r.Reached {
			reached++
		}
	}
	return strings.Join([]string{
		fmt.Sprintf("episodes: %d across %d fork-identical environments", len(rewards), envCount),
		"grader isolation: grading ran in a machine no policy ever touched",
		fmt.Sprintf("goal reached: %d/%d, mean reward %.3f", reached, len(rewards), sum/float64(len(rewards))),
		fmt.Sprintf("wall-clock: %.1fs — episodes in parallel, grading once", wallSeconds),
	}, "\n")
}

// runEpisodes rolls out in parallel across machines and grades in isolation.
func runEpisodes(machines []machine, grader machine) ([]reward, error) {
	trajectories := make([]trajectory, len(machines))
	errs := make([]error, len(machines))
	var wg sync.WaitGroup
	for i, m := range machines {
		wg.Add(1)
		go func(i int, m machine) {
			defer wg.Done()
			t, err := rolloutEpisode(m, i)
			trajectories[i] = t
			errs[i] = err
		}(i, m)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return gradeInIsolation(grader, trajectories)
}
