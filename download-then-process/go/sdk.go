// SDK adapter — implements the machine interface against gravixlayer-go.
// Everything testable lives in main.go; this is the boundary.
package main

import (
	"context"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkMachine struct {
	client *gravixlayer.Client
	rtID   string
}

func newSdkMachine() (machine, error) {
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: template})
	if err != nil {
		return nil, err
	}
	return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
}

func (s *sdkMachine) id() string { return s.rtID }

func (s *sdkMachine) writeFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.rtID, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkMachine) readFile(path string) (string, error) {
	res, err := s.client.Runtime.Files.Read(context.Background(), s.rtID, path, 0, 0)
	if err != nil {
		return "", err
	}
	return res.Content, nil
}

func (s *sdkMachine) runCmd(command string, args []string, timeoutSeconds int, background bool) (cmdResult, error) {
	opts := gravixlayer.RunCommandOptions{Command: command, Args: args}
	if timeoutSeconds > 0 {
		opts.TimeoutSeconds = &timeoutSeconds
	}
	if background {
		// background execution is StartCommand, not a flag — the handle is
		// dropped deliberately: the portal's lifetime is the runtime's lifetime
		_, err := s.client.Runtime.StartCommand(context.Background(), s.rtID, gravixlayer.StartCommandOptions{RunCommandOptions: opts})
		return cmdResult{success: err == nil}, err
	}
	res, err := s.client.Runtime.RunCommand(context.Background(), s.rtID, opts)
	if err != nil {
		return cmdResult{}, err
	}
	return cmdResult{stdout: trimTrailingNewline(res.Stdout), stderr: res.Stderr, exitCode: res.ExitCode, success: res.Success}, nil
}

func trimTrailingNewline(s string) string {
	for len(s) > 0 && s[len(s)-1] == '\n' {
		s = s[:len(s)-1]
	}
	return s
}

func (s *sdkMachine) browserOpen(headless bool) (string, error) {
	opts := gravixlayer.BrowserOpenOptions{}
	opts.Headless = &headless
	info, err := s.client.Runtime.Browser.Open(context.Background(), s.rtID, opts)
	if err != nil {
		return "", err
	}
	return info.BrowserID, nil
}

func (s *sdkMachine) browserNavigate(browserID, url string) (bool, error) {
	res, err := s.client.Runtime.Browser.Navigate(context.Background(), s.rtID, browserID, url, gravixlayer.NavigateOptions{})
	if err != nil {
		return false, err
	}
	return res.Settled, nil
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
		gravixlayer.ElementTarget{By: target.By, Value: target.Value}, text, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserClick(browserID string, target elementTarget) error {
	_, err := s.client.Runtime.Browser.Click(context.Background(), s.rtID, browserID,
		gravixlayer.ElementTarget{By: target.By, Value: target.Value}, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserDownloads(browserID, waitName string, timeoutMS int) ([]downloadEntry, error) {
	entries, err := s.client.Runtime.Browser.Downloads(context.Background(), s.rtID, browserID, waitName, timeoutMS)
	if err != nil {
		return nil, err
	}
	out := make([]downloadEntry, len(entries))
	for i, e := range entries {
		out[i] = downloadEntry{Filename: e.Filename, State: e.State, Path: e.Path, Bytes: e.Bytes}
	}
	return out, nil
}

func (s *sdkMachine) kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.rtID)
	return err
}
