// SDK adapter — implements the client interface against gravixlayer-go.
// This guide is multi-machine by design (parent + forks), so the adapter is
// runtime-id-addressed rather than machine-bound. Everything testable lives
// in main.go; this is the boundary.
package main

import (
	"context"
	"fmt"
	"os"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkClient struct {
	gx *gravixlayer.Client
}

func realClient() (*sdkClient, error) {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		return nil, fmt.Errorf("GRAVIXLAYER_API_KEY is not set — the one required secret")
	}
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	return &sdkClient{gx: gx}, nil
}

func (c *sdkClient) create() (string, error) {
	rt, err := c.gx.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: "desktop-small"})
	if err != nil {
		return "", err
	}
	return rt.RuntimeID, nil
}

func (c *sdkClient) fork(rtID string, count int) ([]string, error) {
	resp, err := c.gx.Runtime.Fork(context.Background(), rtID, gravixlayer.ForkRuntimeOptions{Count: count})
	if err != nil {
		return nil, err
	}
	ids := []string{}
	for _, child := range resp.Children {
		if child.Runtime != nil && child.Runtime.RuntimeID != "" {
			ids = append(ids, child.Runtime.RuntimeID)
		}
	}
	return ids, nil
}

func (c *sdkClient) writeFile(rtID, path, content string) error {
	_, err := c.gx.Runtime.Files.Write(context.Background(), rtID, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (c *sdkClient) runCmd(rtID, command string, args []string, timeoutSeconds int) (cmdResult, error) {
	opts := gravixlayer.RunCommandOptions{Command: command, Args: args}
	if timeoutSeconds > 0 {
		opts.TimeoutSeconds = &timeoutSeconds
	}
	res, err := c.gx.Runtime.RunCommand(context.Background(), rtID, opts)
	if err != nil {
		return cmdResult{}, err
	}
	return cmdResult{stdout: res.Stdout, success: res.Success}, nil
}

func (c *sdkClient) enableDisplay(rtID string) error {
	_, err := c.gx.Runtime.Display.Enable(context.Background(), rtID, map[string]any{})
	return err
}

func (c *sdkClient) act(rtID string, actions []map[string]any, settleMs, timeoutMs int) error {
	params := map[string]any{}
	if settleMs > 0 {
		params["settle_ms"] = settleMs
	}
	if timeoutMs > 0 {
		params["timeout_ms"] = timeoutMs
	}
	_, err := c.gx.Runtime.Display.Act(context.Background(), rtID, actions, params)
	return err
}

func (c *sdkClient) windows(rtID string) ([]windowInfo, error) {
	out, err := c.gx.Runtime.Display.Windows(context.Background(), rtID, "")
	if err != nil {
		return nil, err
	}
	wins := []windowInfo{}
	raw, _ := out["windows"].([]any)
	for _, w := range raw {
		m, _ := w.(map[string]any)
		title, _ := m["title"].(string)
		id, _ := m["id"].(float64)
		wins = append(wins, windowInfo{id: int(id), title: title})
	}
	return wins, nil
}

func (c *sdkClient) windowOp(rtID string, windowID int, op string) error {
	_, err := c.gx.Runtime.Display.WindowOp(context.Background(), rtID, windowID, op, map[string]any{})
	return err
}

func (c *sdkClient) kill(rtID string) {
	_, _ = c.gx.Runtime.Kill(context.Background(), rtID)
}

func shOn(c *sdkClient, rtID, cmd string, timeout int) (cmdResult, error) {
	return c.runCmd(rtID, "sh", []string{"-c", cmd}, timeout)
}
