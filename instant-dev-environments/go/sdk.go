// SDK adapter — implements the sandbox/snapshotter interfaces against
// gravixlayer-go. Everything testable lives in main.go; this is the boundary.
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

func newSdkClient() (*gravixlayer.Client, error) {
	return gravixlayer.NewClient()
}

func createSandbox(client *gravixlayer.Client) func() (sandbox, error) {
	return func() (sandbox, error) {
		rt, err := client.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Template: template})
		if err != nil {
			return nil, err
		}
		return &sdkSandbox{client: client, id: rt.RuntimeID}, nil
	}
}

func createSandboxFromSnapshot(client *gravixlayer.Client) func(string) (sandbox, error) {
	return func(snapshot string) (sandbox, error) {
		rt, err := client.Runtime.Create(context.Background(), gravixlayer.CreateRuntimeOptions{Snapshot: snapshot})
		if err != nil {
			return nil, err
		}
		return &sdkSandbox{client: client, id: rt.RuntimeID}, nil
	}
}

func (s *sdkSandbox) RuntimeID() string { return s.id }

func (s *sdkSandbox) WriteFile(path, content string) error {
	_, err := s.client.Runtime.Files.Write(context.Background(), s.id, path, content, gravixlayer.WriteFileOptions{})
	return err
}

func (s *sdkSandbox) RunCommand(command string, timeoutSeconds int, args ...string) (string, error) {
	res, err := s.client.Runtime.RunCommand(context.Background(), s.id, gravixlayer.RunCommandOptions{
		Command:        command,
		Args:           args,
		TimeoutSeconds: &timeoutSeconds,
	})
	if err != nil {
		return "", err
	}
	if !res.Success {
		return res.Stdout, fmt.Errorf("exit %d: %s", res.ExitCode, res.Stderr)
	}
	return res.Stdout, nil
}

func (s *sdkSandbox) Kill() error {
	_, err := s.client.Runtime.Kill(context.Background(), s.id)
	return err
}

type sdkSnapshotter struct {
	client *gravixlayer.Client
}

func (s sdkSnapshotter) CreateSnapshot(runtimeID, name, kind string) error {
	_, err := s.client.Snapshots.Create(context.Background(), runtimeID, name, gravixlayer.CreateSnapshotOptions{Kind: kind})
	return err
}

func (s sdkSnapshotter) DeleteSnapshot(name string) error {
	_, err := s.client.Snapshots.Delete(context.Background(), name)
	return err
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	iterations, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	client, err := newSdkClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	cold, warm, err := run(context.Background(), createSandbox(client), createSandboxFromSnapshot(client), sdkSnapshotter{client}, iterations)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("\n" + renderTable(cold, warm))
}
