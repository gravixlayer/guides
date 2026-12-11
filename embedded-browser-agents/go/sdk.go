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

func (s *sdkMachine) browserOpen() (string, error) {
	headless := true
	info, err := s.client.Runtime.Browser.Open(context.Background(), s.rtID, gravixlayer.BrowserOpenOptions{Headless: &headless})
	if err != nil {
		return "", err
	}
	return info.BrowserID, nil
}

func (s *sdkMachine) browserClose(browserID string) error {
	return s.client.Runtime.Browser.Close(context.Background(), s.rtID, browserID)
}

func (s *sdkMachine) browserNavigate(browserID, url string) error {
	_, err := s.client.Runtime.Browser.Navigate(context.Background(), s.rtID, browserID, url, gravixlayer.NavigateOptions{})
	return err
}

func (s *sdkMachine) browserFill(browserID, selector, text string) error {
	_, err := s.client.Runtime.Browser.Fill(context.Background(), s.rtID, browserID,
		gravixlayer.ElementTarget{By: "css", Value: selector}, text, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserClick(browserID, selector string) error {
	_, err := s.client.Runtime.Browser.Click(context.Background(), s.rtID, browserID,
		gravixlayer.ElementTarget{By: "css", Value: selector}, gravixlayer.BrowserActionOptions{})
	return err
}

func (s *sdkMachine) browserEvaluate(browserID, expression string) (any, error) {
	res, err := s.client.Runtime.Browser.Evaluate(context.Background(), s.rtID, browserID, expression, gravixlayer.EvaluateOptions{})
	if err != nil {
		return nil, err
	}
	return res.Value, nil
}

func (s *sdkMachine) browserDownloads(browserID, waitName string, timeoutMs int) ([]downloadEntry, error) {
	entries, err := s.client.Runtime.Browser.Downloads(context.Background(), s.rtID, browserID,
		gravixlayer.BrowserDownloadsOptions{WaitName: waitName, TimeoutMS: timeoutMs})
	if err != nil {
		return nil, err
	}
	out := make([]downloadEntry, 0, len(entries))
	for _, e := range entries {
		out = append(out, downloadEntry{Filename: e.Filename, Path: e.Path, State: e.State, Bytes: e.Bytes})
	}
	return out, nil
}

func (s *sdkMachine) browserApprovalRequest(browserID, message string, timeoutMs int) (map[string]any, error) {
	return s.client.Runtime.Browser.ApprovalRequest(context.Background(), s.rtID, browserID,
		map[string]any{"message": message, "timeout_ms": timeoutMs})
}

func (s *sdkMachine) browserApprovalResolve(browserID, approvalID string, approved bool) error {
	_, err := s.client.Runtime.Browser.ApprovalResolve(context.Background(), s.rtID, browserID, approvalID, approved)
	return err
}

func (s *sdkMachine) browserEvents(browserID string, since int64, waitMs int) (eventStream, error) {
	return s.client.Runtime.Browser.Events(context.Background(), s.rtID, browserID, since, "", waitMs)
}


func (s *sdkMachine) browserView(browserID, role string) (string, error) {
	res, err := s.client.Runtime.Browser.View(context.Background(), s.rtID, browserID, map[string]any{"role": role})
	if err != nil {
		return "", err
	}
	for _, key := range []string{"watchUrl", "watch_url", "browserUrl"} {
		if v, ok := res[key].(string); ok && v != "" {
			return v, nil
		}
	}
	return "", nil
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

type downloadEntry struct {
	Filename string `json:"filename"`
	Path     string `json:"path"`
	State    string `json:"state"`
	Bytes    int64  `json:"bytes"`
}

// eventStream is the browser event stream boundary — the Go SDK's stream
// filters frame noise internally, unlike raw SSE consumption.
type eventStream interface {
	Recv() (*gravixlayer.BrowserEvent, error)
	Close() error
}

// machine is the testable boundary — the SDK adapter lives here, logic in main.go.
type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	browserOpen() (string, error)
	browserClose(browserID string) error
	browserNavigate(browserID, url string) error
	browserFill(browserID, selector, text string) error
	browserClick(browserID, selector string) error
	browserEvaluate(browserID, expression string) (any, error)
	browserDownloads(browserID, waitName string, timeoutMs int) ([]downloadEntry, error)
	browserApprovalRequest(browserID, message string, timeoutMs int) (map[string]any, error)
	browserApprovalResolve(browserID, approvalID string, approved bool) error
	browserEvents(browserID string, since int64, waitMs int) (eventStream, error)
	browserView(browserID, role string) (string, error)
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
