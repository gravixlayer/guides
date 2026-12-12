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
	return cmdResult{stdout: res.Stdout, success: res.Success}, nil
}

func (s *sdkMachine) enableDisplay() error {
	_, err := s.client.Runtime.Display.Enable(context.Background(), s.rtID, map[string]any{})
	return err
}

func (s *sdkMachine) act(actions []map[string]any, settleMs, timeoutMs int) error {
	params := map[string]any{}
	if settleMs > 0 {
		params["settle_ms"] = settleMs
	}
	if timeoutMs > 0 {
		params["timeout_ms"] = timeoutMs
	}
	_, err := s.client.Runtime.Display.Act(context.Background(), s.rtID, actions, params)
	return err
}

func (s *sdkMachine) waitStable(stableMs, timeoutMs int) error {
	_, err := s.client.Runtime.Display.WaitStable(context.Background(), s.rtID, stableMs, timeoutMs)
	return err
}

func (s *sdkMachine) kill() {
	_, _ = s.client.Runtime.Kill(context.Background(), s.rtID)
}

func realCreate() (func() (machine, error), error) {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		return nil, fmt.Errorf("GRAVIXLAYER_API_KEY is not set — the one required secret")
	}
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	return func() (machine, error) {
		rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: "desktop-small"})
		if err != nil {
			return nil, err
		}
		return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
	}, nil
}

// sh runs a shell command string through sh -c.
func sh(m machine, cmd string, timeout int) (cmdResult, error) {
	return m.runCmd("sh", []string{"-c", cmd}, timeout)
}
