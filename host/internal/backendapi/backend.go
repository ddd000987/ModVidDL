package backendapi

import (
	"context"
	"modviddl/host/internal/protocol"
)

type Env struct {
	ComponentDir func(id string) string
	DownloadDir  string
	// CABundle is a PEM file with the Windows trusted roots, or "".
	// Backends pass it to tools that ship their own CA bundle.
	CABundle string
}

type Backend interface {
	ID() string
	Components() []string
	// Probe reads the page at params.URL, or one entry of it when params.PlaylistItem is set.
	Probe(ctx context.Context, env Env, params protocol.ProbeParams) (protocol.ProbeResult, error)
	Download(ctx context.Context, env Env, job protocol.Job, report func(Update)) (outputFile string, err error)
}

type Update struct {
	Title    string
	Progress *protocol.Progress
}
