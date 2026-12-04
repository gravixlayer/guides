// SDK adapter — implements the sandbox interface against gravixlayer-go.
// Everything testable lives in main.go; this file is the thin boundary.
package main

import (
	"context"
	"fmt"
	"os"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

type sdkSandbox struct {
	client *gravixlayer.Client
	id     string
}

func newSdkSandbox(ctx context.Context) (sandbox, error) {
	client, err := gravixlayer.NewClient()
	if err != nil {
		return nil, err
	}
	rt, err := client.Runtime.Create(ctx, gravixlayer.CreateRuntimeOptions{Template: template})
	if err != nil {
		return nil, err
	}
	fmt.Printf("runtime %s: created (%s)\n", rt.RuntimeID, template)
	return &sdkSandbox{client: client, id: rt.RuntimeID}, nil
}

func (s *sdkSandbox) WriteFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.id, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkSandbox) ReadFile(path string) (string, error) {
	f, err := s.client.Runtime.Files.Read(context.Background(), s.id, path, 0, 0)
	if err != nil {
		return "", err
	}
	return f.Content, nil
}

func (s *sdkSandbox) RunCommand(command string, args ...string) error {
	timeout := 30
	res, err := s.client.Runtime.RunCommand(context.Background(), s.id, gravixlayer.RunCommandOptions{
		Command:        command,
		Args:           args,
		TimeoutSeconds: &timeout,
	})
	if err != nil {
		return err
	}
	if !res.Success {
		return fmt.Errorf("exit %d: %s", res.ExitCode, res.Stderr)
	}
	return nil
}

func (s *sdkSandbox) Pause() error {
	return s.client.Runtime.Pause(context.Background(), s.id)
}

func (s *sdkSandbox) Resume() error {
	return s.client.Runtime.Resume(context.Background(), s.id)
}

func (s *sdkSandbox) Kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.id)
	if err == nil {
		fmt.Printf("runtime %s: destroyed\n", s.id)
	}
	return err
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	a, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	proof, err := run(newSdkSandbox, a)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("\n" + renderProof(proof))
	if !(proof.sequenceUnbroken && proof.clockFrozen) {
		os.Exit(1)
	}
}
