// SDK adapter — implements the machine interface against gravixlayer-go.
package main

import (
	"context"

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
	_, err := s.client.Runtime.Pause(context.Background(), s.rtID)
	return err
}

func (s *sdkMachine) resume() error {
	_, err := s.client.Runtime.Resume(context.Background(), s.rtID)
	return err
}

func (s *sdkMachine) kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.rtID)
	return err
}

func newClient() (*gravixlayer.Client, error) {
	return gravixlayer.NewClient()
}

func createRuntime(gx *gravixlayer.Client, template string) (machine, error) {
	rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: template})
	if err != nil {
		return nil, err
	}
	return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
}
