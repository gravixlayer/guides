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


func (s *sdkMachine) pause() error {
	return s.client.Runtime.Pause(context.Background(), s.rtID)
}

func (s *sdkMachine) resume() error {
	return s.client.Runtime.Resume(context.Background(), s.rtID)
}

func (s *sdkMachine) kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.rtID)
	return err
}

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

// machine is the testable boundary — the SDK adapter lives here, the logic in main.go.
type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	pause() error
	resume() error
	kill() error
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
		rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: "browser-small"})
		if err != nil {
			return nil, err
		}
		return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
	}, nil
}
