// SDK adapter — implements the machine/client interfaces against
// gravixlayer-go. Everything testable lives in main.go; this is the boundary.
package main

import (
	"context"
	"fmt"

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
	res, err := s.client.Runtime.RunCommand(context.Background(), s.rtID, gravixlayer.RunCommandOptions{
		Command:        command,
		Args:           args,
		TimeoutSeconds: &timeoutSeconds,
	})
	if err != nil {
		return cmdResult{}, err
	}
	return cmdResult{stdout: res.Stdout, stderr: res.Stderr, exitCode: res.ExitCode}, nil
}

func (s *sdkMachine) kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.rtID)
	return err
}

func newSdkClientAdapter() (client, error) {
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return client{}, err
	}
	return client{
		create: func() (machine, error) {
			rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: template})
			if err != nil {
				return nil, err
			}
			return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
		},
		fork: func(runtimeID string, count int) ([]machine, error) {
			resp, err := gx.Runtime.Fork(context.Background(), runtimeID, gravixlayer.ForkRuntimeOptions{Count: count})
			if err != nil {
				return nil, err
			}
			machines := []machine{}
			for _, child := range resp.Children {
				if child.Error != nil {
					return nil, fmt.Errorf("fork child failed: %s", child.Error.Error)
				}
				if child.Runtime == nil {
					return nil, fmt.Errorf("fork child missing runtime info")
				}
				machines = append(machines, &sdkMachine{client: gx, rtID: child.Runtime.RuntimeID})
			}
			return machines, nil
		},
	}, nil
}
