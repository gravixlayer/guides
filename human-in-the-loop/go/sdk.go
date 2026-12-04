// SDK adapter — implements the machine/browser interfaces against
// gravixlayer-go. Everything testable lives in main.go; this is the boundary.
package main

import (
	"context"
	"fmt"
	"strings"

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

type sdkBrowser struct {
	client *gravixlayer.Client
}

func (b sdkBrowser) open(runtimeID string, headless bool) (string, error) {
	opts := gravixlayer.BrowserOpenOptions{}
	opts.Headless = &headless
	info, err := b.client.Runtime.Browser.Open(context.Background(), runtimeID, opts)
	if err != nil {
		return "", err
	}
	return info.BrowserID, nil
}

func (b sdkBrowser) close(runtimeID, browserID string) {
	b.client.Runtime.Browser.Close(context.Background(), runtimeID, browserID)
}

func (b sdkBrowser) navigate(runtimeID, browserID, url string) error {
	_, err := b.client.Runtime.Browser.Navigate(context.Background(), runtimeID, browserID, url, gravixlayer.NavigateOptions{})
	return err
}

func (b sdkBrowser) fill(runtimeID, browserID string, target map[string]string, text string) error {
	_, err := b.client.Runtime.Browser.Fill(context.Background(), runtimeID, browserID,
		gravixlayer.ElementTarget{By: target["by"], Value: target["value"]}, text, gravixlayer.BrowserActionOptions{})
	return err
}

func (b sdkBrowser) click(runtimeID, browserID string, target map[string]string) error {
	_, err := b.client.Runtime.Browser.Click(context.Background(), runtimeID, browserID,
		gravixlayer.ElementTarget{By: target["by"], Value: target["value"]}, gravixlayer.BrowserActionOptions{})
	return err
}

func (b sdkBrowser) evaluate(runtimeID, browserID, expression string) (any, error) {
	res, err := b.client.Runtime.Browser.Evaluate(context.Background(), runtimeID, browserID, expression, gravixlayer.EvaluateOptions{})
	if err != nil {
		return nil, err
	}
	return res.Value, nil
}

func (b sdkBrowser) view(runtimeID, browserID, role string) (string, error) {
	result, err := b.client.Runtime.Browser.View(context.Background(), runtimeID, browserID, map[string]any{"role": role})
	if err != nil {
		return "", err
	}
	// the Go SDK returns the raw response — watch_url composition is a
	// client-side contract (mirroring the Python SDK): browser_url joined
	// with the view token, so a shared URL can never arrive un-tokened
	base, _ := result["browser_url"].(string)
	vt, _ := result["view_token"].(string)
	if base == "" {
		return "", fmt.Errorf("view response carried no browser_url: %v", result)
	}
	if vt == "" {
		return base, nil
	}
	sep := "?"
	if strings.Contains(base, "?") {
		sep = "&"
	}
	return base + sep + "vt=" + vt, nil
}

func (b sdkBrowser) setControlMode(runtimeID, browserID, mode string) error {
	return b.client.Runtime.Browser.ViewControl(context.Background(), runtimeID, browserID, mode)
}

func newSdkClient() (func() (machine, error), browser, error) {
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return nil, nil, err
	}
	create := func() (machine, error) {
		rt, err := gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: template})
		if err != nil {
			return nil, err
		}
		return &sdkMachine{client: gx, rtID: rt.RuntimeID}, nil
	}
	return create, sdkBrowser{client: gx}, nil
}
