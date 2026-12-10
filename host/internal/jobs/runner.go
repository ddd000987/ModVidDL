package jobs

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"modviddl/host/backends"
	"modviddl/host/internal/protocol"
)

func (s Store) Run(id string) error {
	defer func() {
		if err := s.Schedule(context.Background()); err != nil {
			s.Logger.Printf("schedule after runner exit: %v", err)
		}
	}()
	job, err := s.claim(id)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if s.cancelRequested(id) {
		cancel()
	}
	pollDone := make(chan struct{})
	go func() {
		defer close(pollDone)
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if s.cancelRequested(id) {
					cancel()
					return
				}
			}
		}
	}()
	stage, downloadErr := s.download(ctx, &job)
	wasCancelled := ctx.Err() != nil
	cancel()
	<-pollDone

	unlock, err := s.lock(context.Background())
	if err != nil {
		if stage != nil {
			err = errors.Join(err, stage.cleanup())
		}
		return err
	}
	defer unlock()
	job.RunnerPID = 0
	keepStage := false
	switch {
	case wasCancelled || s.cancelRequested(id):
		job.State = "cancelled"
	case downloadErr != nil:
		var failure *protocol.ErrorInfo
		if errors.As(downloadErr, &failure) && (failure.Code == "component_missing" || failure.Code == "internal") {
			job.fail(failure.Code, failure.Message)
		} else {
			job.fail("backend_failed", downloadErr.Error())
		}
	default:
		output, err := stage.publish()
		if err != nil {
			job.fail("internal", err.Error())
			keepStage = true
		} else {
			job.State, job.OutputFile = "done", output
		}
	}
	if stage != nil && !keepStage {
		if err := stage.cleanup(); err != nil {
			s.Logger.Printf("clean up work folder for %s: %v", id, err)
		}
	}
	if err := s.write(&job); err != nil {
		return err
	}
	_ = os.Remove(s.cancelPath(id))
	return nil
}

func (s Store) claim(id string) (record, error) {
	unlock, err := s.lock(context.Background())
	if err != nil {
		return record{}, err
	}
	defer unlock()
	job, err := s.read(id)
	if err != nil {
		return job, err
	}
	if job.State != "running" || (job.RunnerPID != 0 && job.RunnerPID != os.Getpid()) {
		return job, fmt.Errorf("job %s is not assigned to this runner", id)
	}
	job.RunnerPID = os.Getpid()
	return job, s.write(&job)
}

func (s Store) cancelRequested(id string) bool {
	_, err := os.Stat(s.cancelPath(id))
	return err == nil
}

func (s Store) download(ctx context.Context, job *record) (*staging, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	backend, ok := backends.Find(job.Backend)
	if !ok {
		return nil, fmt.Errorf("unknown backend: %s", job.Backend)
	}
	if err := s.Components.Check(ctx, backend.Components()); err != nil {
		return nil, err
	}
	settings, err := s.Config.Get()
	if err != nil {
		return nil, err
	}
	// Serialize workspace creation and cleanup with other runners for this store.
	unlock, err := s.lock(ctx)
	if err != nil {
		return nil, err
	}
	stage, err := newStaging(settings.DownloadDir, job.ID)
	unlock()
	if err != nil {
		return nil, protocol.Fail("internal", "create job work folder: "+err.Error())
	}
	var last time.Time
	env := s.BackendEnv(stage.dir)
	output, err := backend.Download(ctx, env, job.Job, func(update backends.Update) {
		if update.Title != "" {
			job.Title = update.Title
		}
		if update.Progress != nil {
			job.Progress = update.Progress
		}
		if time.Since(last) >= 250*time.Millisecond {
			if err := s.write(job); err != nil {
				s.Logger.Printf("write progress for %s: %v", job.ID, err)
			}
			last = time.Now()
		}
	})
	if err != nil {
		return stage, err
	}
	return stage, stage.collect(output)
}
