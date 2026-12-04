// SDK adapter — the template-catalog lookup is the harness's only direct SDK
// touch; everything else orchestrates the benchmark's own Python tooling.
package main

import (
	"context"

	gravixlayer "github.com/gravixlayer/gravixlayer-go"
)

func templateExists(name string) (bool, error) {
	gx, err := gravixlayer.NewClient()
	if err != nil {
		return false, err
	}
	resp, err := gx.Templates.List(context.Background(), gravixlayer.ListTemplatesOptions{})
	if err != nil {
		return false, err
	}
	for _, t := range resp.Templates {
		if t.Name == name {
			return true, nil
		}
	}
	return false, nil
}
