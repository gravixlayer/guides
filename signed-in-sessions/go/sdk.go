// SDK adapter — implements the machine interface against gravixlayer-go.
// Browser method shapes copied from the live-verified download-then-process adapter.
package main

import (
	"context"
	"fmt"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkMachine struct {
	client *gravixlayer.Client
	rtID   string
	ipAddr string
}

func (s *sdkMachine) id() string  { return s.rtID }
func (s *sdkMachine) ip() string { return s.ipAddr }

func (s *sdkMachine) writeFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.rtID, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkMachine) runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error) {
	opts := gravixlayer.RunCommandOptions{Command: command, Args: args}
	if timeoutSeconds > 0 {
		opts.TimeoutSeconds = &timeoutSeconds
	}
	if background {
		// background execution is StartCommand, not a flag — the handle is
		// dropped deliberately: the server's lifetime is the runtime's lifetime
		_, err := s.client.Runtime.StartCommand(context.Background(), s.rtID, gravixlayer.StartCommandOptions{RunCommandOptions: opts})
		return cmdResult{success: err == nil}, err
	}
	res, err := s.client.Runtime.RunCommand(context.Background(), s.rtID, opts)
	if err != nil {
		return cmdResult{}, err
	}
	return cmdResult{stdout: res.Stdout, stderr: res.Stderr, exitCode: res.ExitCode, success: res.Success}, nil
}

func (s *sdkMachine) browserOpen() (string, error) {
	info, err := s.client.Runtime.Browser.Open(context.Background(), s.rtID, gravixlayer.BrowserOpenOptions{})
	if err != nil {
		return "", err
	}
	return info.BrowserID, nil
}

func (s *sdkMachine) browserNavigate(browserID, url string) error {
	_, err := s.client.Runtime.Browser.Navigate(context.Background(), s.rtID, browserID, url, gravixlayer.NavigateOptions{})
	return err
}

func (s *sdkMachine) browserEvaluate(browserID, expression string) (any, error) {
	res, err := s.client.Runtime.Browser.Evaluate(context.Background(), s.rtID, browserID, expression, gravixlayer.EvaluateOptions{})
	if err != nil {
		return nil, err
	}
	return res.Value, nil
}

func (s *sdkMachine) browserFill(browserID string, target elementTarget, text string) error {
	_, err := s.client.Runtime.Browser.Fill(context.Background(), s.rtID, browserID,
		gravixlayer.ElementTarget{By: target.by, Value: target.value}, text, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserClick(browserID string, target elementTarget) error {
	_, err := s.client.Runtime.Browser.Click(context.Background(), s.rtID, browserID,
		gravixlayer.ElementTarget{By: target.by, Value: target.value}, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserClose(browserID string) error {
	return s.client.Runtime.Browser.Close(context.Background(), s.rtID, browserID)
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
	return &sdkMachine{client: gx, rtID: rt.RuntimeID, ipAddr: rt.IPAddress}, nil
}

func createRuntimes(gx *gravixlayer.Client, template string, count int) ([]machine, error) {
	machines := make([]machine, 0, count)
	for i := 0; i < count; i++ {
		m, err := createRuntime(gx, template)
		if err != nil {
			for _, created := range machines {
				created.kill() //nolint:errcheck
			}
			return nil, fmt.Errorf("portal machine %d: %w", i, err)
		}
		machines = append(machines, m)
	}
	return machines, nil
}
