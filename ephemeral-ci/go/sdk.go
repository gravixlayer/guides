// SDK adapter — implements the sandbox interface against gravixlayer-go.
package main

import (
	"context"
	"fmt"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkSandbox struct {
	client *gravixlayer.Client
	id     string
}

func newSdkSandbox(ctx context.Context) (*sdkSandbox, error) {
	client, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	rt, err := client.Runtime.Create(ctx, gravixlayer.CreateRuntimeOptions{Template: template})
	if err != nil {
		return nil, err
	}
	return &sdkSandbox{client: client, id: rt.RuntimeID}, nil
}

func (s *sdkSandbox) RuntimeID() string { return s.id }

func (s *sdkSandbox) WriteFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.id, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkSandbox) RunCommand(command string, timeoutSeconds int, workingDir string, args ...string) (string, string, int, error) {
	res, err := s.client.Runtime.RunCommand(context.Background(), s.id, gravixlayer.RunCommandOptions{
		Command:        command,
		Args:           args,
		WorkingDir:     workingDir,
		TimeoutSeconds: &timeoutSeconds,
	})
	if err != nil {
		return "", "", 1, err
	}
	if !res.Success && res.ExitCode == 0 {
		return res.Stdout, res.Stderr, 1, fmt.Errorf("command failed: %s", res.Error)
	}
	return res.Stdout, res.Stderr, res.ExitCode, nil
}

func (s *sdkSandbox) Kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.id)
	return err
}
