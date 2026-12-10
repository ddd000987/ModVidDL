package jobs

import (
	"context"
	"fmt"
	"slices"

	"modviddl/host/internal/procutil"
	"modviddl/host/internal/protocol"
)

func (s Store) Schedule(ctx context.Context) error {
	unlock, err := s.lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	jobs, err := s.records()
	if err != nil {
		return err
	}
	config, err := s.Config.Get()
	if err != nil {
		return err
	}
	running := 0
	for _, job := range jobs {
		if job.State != "running" {
			continue
		}
		alive, err := procutil.Alive(job.RunnerPID)
		if err != nil {
			return fmt.Errorf("check runner for %s: %w", job.ID, err)
		}
		if alive {
			running++
			continue
		}
		job.fail("runner_lost", "job runner exited before recording a result")
		if err := s.write(&job); err != nil {
			return err
		}
		discardStaging(config.DownloadDir, job.ID, s.Logger)
	}
	for _, job := range slices.Backward(jobs) {
		if running >= config.MaxConcurrent {
			break
		}
		if job.State != "queued" {
			continue
		}
		job.State = "running"
		if err := s.write(&job); err != nil {
			return err
		}
		process, err := procutil.SpawnDetached(s.Executable, []string{"--job", job.ID}, s.Logger.Printf)
		if err != nil {
			job.fail("backend_failed", "start job runner: "+err.Error())
			if err := s.write(&job); err != nil {
				return err
			}
			continue
		}
		job.RunnerPID = process.Pid
		if err := s.write(&job); err != nil {
			_ = process.Kill()
			_ = process.Release()
			return err
		}
		_ = process.Release()
		running++
	}
	return nil
}

func (j *record) fail(code, message string) {
	j.State = "error"
	j.Error = protocol.Fail(code, message)
	j.RunnerPID = 0
}
