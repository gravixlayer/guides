// SDK adapter — implements the machine interface against gravixlayer-go.
// Everything testable lives in main.go; this is the boundary.
package main

import (
	"context"
	"fmt"
	"os"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkMachine struct {
	client *gravixlayer.Client
	rtID   string
}

func (s *sdkMachine) id() string { return s.rtID }

func (s *sdkMachine) writeFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.rtID, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkMachine) runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error) {
	opts := gravixlayer.RunCommandOptions{Command: command, Args: args}
	if timeoutSeconds > 0 {
		opts.TimeoutSeconds = &timeoutSeconds
	}
	res, err := s.client.Runtime.RunCommand(context.Background(), s.rtID, opts)
	if err != nil {
		return cmdResult{}, err
	}
	return cmdResult{stdout: res.Stdout, stderr: res.Stderr, exitCode: res.ExitCode, success: res.Success}, nil
}

func (s *sdkMachine) kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.rtID)
	return err
}

func realCreate() (func() (machine, error), error) {
	c, err := realFleetClient()
	if err != nil {
		return nil, err
	}
	return c.create, nil
}

// realFleetClient provisions machines through the SDK, including fork — the
// verified contract: ForkRuntimeOptions{Count}, children carry either a
// runtime or a failure, and partial attribution is no attribution.
type sdkFleetClient struct {
	gx *gravixlayer.Client
}

func realFleetClient() (*sdkFleetClient, error) {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		return nil, fmt.Errorf("GRAVIXLAYER_API_KEY is not set — the one required secret")
	}
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	return &sdkFleetClient{gx: gx}, nil
}

func (c *sdkFleetClient) create() (machine, error) {
	rt, err := c.gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: "base-small"})
	if err != nil {
		return nil, err
	}
	return &sdkMachine{client: c.gx, rtID: rt.RuntimeID}, nil
}

func (c *sdkFleetClient) fork(base machine, count int) ([]machine, error) {
	resp, err := c.gx.Runtime.Fork(context.Background(), base.id(), gravixlayer.ForkRuntimeOptions{Count: count})
	if err != nil {
		return nil, err
	}
	children := make([]machine, 0, count)
	for _, child := range resp.Children {
		if child.Error != nil {
			return nil, fmt.Errorf("fork child failed: %s", child.Error.Error)
		}
		if child.Runtime == nil || child.Runtime.RuntimeID == "" {
			return nil, fmt.Errorf("fork child missing runtime id")
		}
		children = append(children, &sdkMachine{client: c.gx, rtID: child.Runtime.RuntimeID})
	}
	if len(children) != count {
		return nil, fmt.Errorf("fork returned %d/%d children", len(children), count)
	}
	return children, nil
}
