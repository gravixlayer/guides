// SDK adapter — implements machine + displayService against gravixlayer-go.
// Display shapes verified against the v0.1.3 module source.
package main

import (
	"context"
	"encoding/json"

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

// sdkDisplay adapts the client-level RuntimeDisplayService to the displayService interface.
type sdkDisplay struct {
	client *gravixlayer.Client
}

func (d *sdkDisplay) enable(runtimeID string) error {
	_, err := d.client.Runtime.Display.Enable(context.Background(), runtimeID, map[string]any{})
	return err
}

func (d *sdkDisplay) status(runtimeID string) (string, error) {
	out, err := d.client.Runtime.Display.Status(context.Background(), runtimeID)
	if err != nil {
		return "", err
	}
	body, err := json.Marshal(out)
	return string(body), err
}

func (d *sdkDisplay) typeText(runtimeID, text string) error {
	return d.client.Runtime.Display.Type(context.Background(), runtimeID, text, nil)
}

func (d *sdkDisplay) press(runtimeID, key string) error {
	return d.client.Runtime.Display.Press(context.Background(), runtimeID, key)
}

func (d *sdkDisplay) screenshot(runtimeID string) (string, error) {
	out, err := d.client.Runtime.Display.Screenshot(context.Background(), runtimeID, map[string]any{})
	if err != nil {
		return "", err
	}
	for _, key := range []string{"data", "image", "png", "bytes", "base64"} {
		if v, ok := out[key].(string); ok {
			return v, nil
		}
	}
	body, err := json.Marshal(out)
	return string(body), err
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

func newDisplay(gx *gravixlayer.Client) displayService {
	return &sdkDisplay{client: gx}
}


