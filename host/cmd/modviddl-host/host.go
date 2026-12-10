package main

import (
	"context"
	"errors"
	"io"
	"log"
	"os"
	"sync"

	"modviddl/host/backends"
	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/components"
	"modviddl/host/internal/config"
	"modviddl/host/internal/jobs"
	"modviddl/host/internal/nm"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
)

func newJobStore(dir paths.DataDir, logger *log.Logger) (jobs.Store, error) {
	exe, err := os.Executable()
	if err != nil {
		return jobs.Store{}, err
	}
	if err := os.MkdirAll(string(dir), 0755); err != nil {
		return jobs.Store{}, err
	}
	return jobs.Store{
		Dir: dir, Config: config.Store{Dir: dir}, Components: components.Manager{Dir: dir}, Executable: exe, Logger: logger,
	}, nil
}

func serve(input io.Reader, output io.Writer, store jobs.Store) int {
	ctx, cancel := context.WithCancel(context.Background())
	var workers sync.WaitGroup
	defer func() {
		cancel()
		workers.Wait()
	}()
	writer := protocol.NewWriter(output)
	emit := func(name string, data any) {
		if ctx.Err() != nil {
			return
		}
		if err := writer.Event(name, data); err != nil {
			store.Logger.Printf("write %s event: %v", name, err)
		}
	}
	dispatch := handlers(store, func(progress protocol.ComponentProgress) { emit("components.progress", progress) })
	watch := store.Watcher(func(job protocol.JobResult) { emit("job.updated", job) })
	workers.Go(func() { watch(ctx) })
	if err := store.Schedule(ctx); err != nil {
		store.Logger.Printf("schedule at startup: %v", err)
	}
	for {
		message, err := nm.Read(input)
		if errors.Is(err, io.EOF) {
			return 0
		}
		if err != nil {
			store.Logger.Printf("read native message: %v", err)
			return 1
		}
		workers.Go(func() {
			if err := writer.Response(dispatch.Handle(ctx, message)); err != nil {
				store.Logger.Printf("write native response: %v", err)
			}
		})
	}
}

func handlers(store jobs.Store, progress func(protocol.ComponentProgress)) protocol.Dispatch {
	manager := store.Components
	return protocol.Dispatch{
		"hello": protocol.Params(func(context.Context, protocol.Empty) (any, error) {
			components, err := manager.Status()
			if err != nil {
				return nil, err
			}
			infos := make([]protocol.BackendInfo, 0)
			for _, b := range backends.All() {
				infos = append(infos, protocol.BackendInfo{ID: b.ID(), Components: append([]string{}, b.Components()...)})
			}
			return protocol.HelloResult{HostVersion: buildinfo.Version, ProtocolVersion: buildinfo.ProtocolVersion, OS: "windows",
				Components: components.Components, Backends: infos}, nil
		}),
		"config.get": protocol.Params(func(context.Context, protocol.Empty) (any, error) { return store.Config.Get() }),
		"config.set": protocol.Params(func(ctx context.Context, params protocol.ConfigPatch) (any, error) {
			config, err := store.Config.Set(ctx, params)
			if err == nil && params.MaxConcurrent != nil {
				if scheduleErr := store.Schedule(ctx); scheduleErr != nil {
					store.Logger.Printf("schedule after config change: %v", scheduleErr)
				}
			}
			return config, err
		}),
		"components.status": protocol.Params(func(context.Context, protocol.Empty) (any, error) { return manager.Status() }),
		"components.ensure": protocol.Params(func(ctx context.Context, params protocol.EnsureParams) (any, error) {
			ids, err := backendComponents(params.Backends)
			if err != nil {
				return nil, err
			}
			return manager.Ensure(ctx, ids, progress)
		}),
		"components.update": protocol.Params(func(ctx context.Context, params protocol.IDsParams) (any, error) {
			return manager.Update(ctx, params.IDs, progress)
		}),
		"components.prune": protocol.Params(func(ctx context.Context, params protocol.PruneParams) (any, error) {
			ids, err := backendComponents(params.KeepBackends)
			if err != nil {
				return nil, err
			}
			return manager.Prune(ctx, ids, store.LockIdle)
		}),
		"probe": protocol.Params(func(ctx context.Context, params protocol.ProbeParams) (any, error) {
			backend, err := jobs.ValidateProbe(params)
			if err != nil {
				return nil, err
			}
			if err := manager.Check(ctx, backend.Components()); err != nil {
				return nil, err
			}
			settings, err := store.Config.Get()
			if err != nil {
				return nil, err
			}
			env := store.BackendEnv(settings.DownloadDir)
			result, err := backend.Probe(ctx, env, params.URL)
			if err != nil {
				return nil, protocol.Fail("backend_failed", err.Error())
			}
			return result, nil
		}),
		"job.start": protocol.Params(func(ctx context.Context, params protocol.StartParams) (any, error) { return store.Start(ctx, params) }),
		"job.list":  protocol.Params(func(context.Context, protocol.Empty) (any, error) { return store.List() }),
		"job.cancel": protocol.Params(func(ctx context.Context, params protocol.IDParams) (any, error) {
			if params.ID == "" {
				return nil, protocol.Fail("bad_request", "missing job id")
			}
			return store.Cancel(ctx, params.ID)
		}),
		"job.remove": protocol.Params(func(ctx context.Context, params protocol.IDsParams) (any, error) {
			return store.Remove(ctx, params.IDs)
		}),
		"job.reveal": protocol.Params(func(_ context.Context, params protocol.IDParams) (any, error) {
			if params.ID == "" {
				return nil, protocol.Fail("bad_request", "missing job id")
			}
			return protocol.Empty{}, store.Reveal(params.ID)
		}),
	}
}

func backendComponents(ids []string) ([]string, error) {
	if ids == nil {
		return nil, protocol.Fail("bad_request", "missing backend list")
	}
	components := []string{}
	for _, id := range ids {
		backend, ok := backends.Find(id)
		if !ok {
			return nil, protocol.Fail("bad_request", "unknown backend: "+id)
		}
		components = append(components, backend.Components()...)
	}
	return components, nil
}
