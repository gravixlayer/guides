package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestParseArgs(t *testing.T) {
	n, err := parseArgs(nil)
	if err != nil || n != 8 {
		t.Fatalf("default: got %d err %v", n, err)
	}
	n, _ = parseArgs([]string{"--episodes", "16"})
	if n != 16 {
		t.Fatalf("want 16, got %d", n)
	}
	if _, err := parseArgs([]string{"--episodes", "0"}); err == nil {
		t.Fatal("zero episodes must be rejected")
	}
}

func TestScriptsAreRealAndSeparate(t *testing.T) {
	if !strings.Contains(environmentScript, "def rollout(seed):") {
		t.Fatal("environment script must implement rollout")
	}
	if strings.Contains(graderScript, "import env") {
		t.Fatal("grader must never import the environment — separation is textual too")
	}
	if !strings.Contains(graderScript, "reward") {
		t.Fatal("grader must compute reward")
	}
}

type fakeMachine struct {
	rid   string
	log   *[]string
	files map[string]string
}

func newFake(rid string, log *[]string) *fakeMachine {
	return &fakeMachine{rid: rid, log: log, files: map[string]string{}}
}

func (f *fakeMachine) id() string                        { return f.rid }
func (f *fakeMachine) writeFile(p, c string) error       { f.files[p] = c; return nil }
func (f *fakeMachine) kill() error                       { *f.log = append(*f.log, f.rid+":kill"); return nil }
func (f *fakeMachine) runCmd(command string, args []string, timeout int) (cmdResult, error) {
	joined := strings.Join(args, " ")
	switch {
	case strings.Contains(joined, "mkdir"):
		return cmdResult{success: true}, nil
	case strings.Contains(joined, "env.py"):
		*f.log = append(*f.log, f.rid+":rollout")
		return cmdResult{success: true, stdout: "rolled out\n"}, nil
	case strings.Contains(joined, "traj-") && strings.HasPrefix(joined, "-c cat"):
		traj := trajectory{Seed: 42, Trajectory: [][]int{{0, 0}, {4, 4}}, Final: []int{4, 4}, Steps: 8}
		body, _ := json.Marshal(traj)
		return cmdResult{success: true, stdout: string(body)}, nil
	case strings.Contains(joined, "traj-"):
		traj := trajectory{Seed: 42, Trajectory: [][]int{{0, 0}, {4, 4}}, Final: []int{4, 4}, Steps: 8}
		body, _ := json.Marshal(traj)
		return cmdResult{success: true, stdout: string(body)}, nil
	case strings.Contains(joined, "grader.py"):
		*f.log = append(*f.log, f.rid+":grade")
		return cmdResult{success: true, stdout: `{"graded":1}` + "\n"}, nil
	case strings.Contains(joined, "rewards.json"):
		body, _ := json.Marshal([]reward{{Seed: 42, Reward: 0.92, Reached: true, Steps: 8}})
		return cmdResult{success: true, stdout: string(body)}, nil
	}
	return cmdResult{success: true}, nil
}

func TestRolloutReturnsParsedTrajectory(t *testing.T) {
	log := []string{}
	traj, err := rolloutEpisode(newFake("e1", &log), 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(traj.Final) != 2 || traj.Final[0] != 4 {
		t.Fatalf("final position wrong: %v", traj.Final)
	}
}

func TestGradeInIsolation(t *testing.T) {
	log := []string{}
	rewards, err := gradeInIsolation(newFake("grader", &log), []trajectory{
		{Seed: 42, Trajectory: [][]int{{0, 0}, {4, 4}}, Final: []int{4, 4}, Steps: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(rewards) != 1 {
		t.Fatalf("want 1 reward, got %d", len(rewards))
	}
	found := false
	for _, l := range log {
		if l == "grader:grade" {
			found = true
		}
	}
	if !found {
		t.Fatal("grader script never ran")
	}
}

func TestRunEpisodesParallelAndIsolated(t *testing.T) {
	log := []string{}
	machines := []machine{newFake("e1", &log), newFake("e2", &log)}
	grader := newFake("grader", &log)
	rewards, err := runEpisodes(machines, grader)
	if err != nil {
		t.Fatal(err)
	}
	if len(rewards) != 1 {
		t.Fatalf("want rewards, got %d", len(rewards))
	}
	rollouts := 0
	for _, l := range log {
		if strings.HasSuffix(l, ":rollout") {
			rollouts++
		}
	}
	if rollouts != 2 {
		t.Fatalf("both episode machines must roll out, got %d", rollouts)
	}
}

func TestRenderReport(t *testing.T) {
	out := renderReport([]reward{
		{Seed: 1, Reward: 0.9, Reached: true, Steps: 5},
		{Seed: 2, Reward: -0.3, Reached: false, Steps: 20},
	}, 2, 12.5)
	if !strings.Contains(out, "goal reached: 1/2") {
		t.Fatal(out)
	}
	if !strings.Contains(out, "mean reward 0.300") {
		t.Fatal(out)
	}
	if !strings.Contains(out, "grader isolation") {
		t.Fatal(out)
	}
}
