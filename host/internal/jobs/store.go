package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/windows"
	"modviddl/host/backends"
	"modviddl/host/internal/certs"
	"modviddl/host/internal/components"
	"modviddl/host/internal/config"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

type Store struct {
	Dir        paths.DataDir
	Config     config.Store
	Components components.Manager
	Executable string
	Logger     *log.Logger
}

type record struct {
	protocol.Job
	RunnerPID int `json:"runnerPid"`
}

var jobID = regexp.MustCompile(`^j_[a-zA-Z0-9]+$`)

func (s Store) path(id string) string       { return filepath.Join(s.Dir.Jobs(), id+".json") }
func (s Store) cancelPath(id string) string { return filepath.Join(s.Dir.Jobs(), id+".cancel") }

func (s Store) read(id string) (record, error) {
	var job record
	if !jobID.MatchString(id) {
		return job, unknownJob(id)
	}
	err := statefile.Read(s.path(id), &job)
	if errors.Is(err, os.ErrNotExist) {
		err = unknownJob(id)
	}
	if err == nil && job.ID != id {
		err = fmt.Errorf("invalid record for job %s", id)
	}
	return job, err
}

func unknownJob(id string) error { return protocol.Fail("not_found", "unknown job: "+id) }

func (s Store) write(job *record) error {
	job.UpdatedAt = stamp()
	return statefile.Write(s.path(job.ID), job)
}

func stamp() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func (s Store) records() ([]record, error) {
	entries, err := os.ReadDir(s.Dir.Jobs())
	if errors.Is(err, os.ErrNotExist) {
		return []record{}, nil
	}
	if err != nil {
		return nil, err
	}
	jobs := make([]record, 0, len(entries))
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), ".json")
		if entry.IsDir() || !ok || !jobID.MatchString(id) {
			continue
		}
		job, err := s.read(id)
		if err != nil {
			var failure *protocol.ErrorInfo
			if errors.As(err, &failure) && failure.Code == "not_found" {
				continue
			}
			return nil, err
		}
		jobs = append(jobs, job)
	}
	slices.SortFunc(jobs, func(a, b record) int {
		at, _ := time.Parse(time.RFC3339Nano, a.CreatedAt)
		bt, _ := time.Parse(time.RFC3339Nano, b.CreatedAt)
		if order := bt.Compare(at); order != 0 {
			return order
		}
		return strings.Compare(b.ID, a.ID)
	})
	return jobs, nil
}

func (s Store) List() (protocol.ListResult, error) {
	records, err := s.records()
	jobs := make([]protocol.Job, 0, len(records))
	for _, job := range records {
		jobs = append(jobs, job.Job)
	}
	return protocol.ListResult{Jobs: jobs}, err
}

func (s Store) lock(ctx context.Context) (func(), error) {
	if err := os.MkdirAll(s.Dir.Jobs(), 0755); err != nil {
		return nil, err
	}
	return statefile.Lock(ctx, filepath.Join(s.Dir.Jobs(), ".lock"))
}

func active(job record) bool { return job.State == "queued" || job.State == "running" }

func (s Store) LockIdle(ctx context.Context) (func(), error) {
	unlock, err := s.lock(ctx)
	if err != nil {
		return nil, err
	}
	jobs, err := s.records()
	if err == nil && slices.ContainsFunc(jobs, active) {
		err = protocol.Fail("busy", "jobs are queued or running")
	}
	if err != nil {
		unlock()
		return nil, err
	}
	return unlock, nil
}

func ValidateProbe(params protocol.ProbeParams) (backends.Backend, error) {
	backend, ok := backends.Find(params.Backend)
	if !ok {
		return nil, protocol.Fail("bad_request", "unknown backend: "+params.Backend)
	}
	parsed, err := url.Parse(params.URL)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, protocol.Fail("bad_request", "url must be an HTTP or HTTPS URL")
	}
	if err := validatePlaylistItem(params.PlaylistItem); err != nil {
		return nil, err
	}
	return backend, nil
}

func validatePlaylistItem(item *int) error {
	if item != nil && (*item < 1 || *item > 1000) {
		return protocol.Fail("bad_request", "playlistItem must be from 1 to 1000")
	}
	return nil
}

func (s Store) Start(ctx context.Context, p protocol.StartParams) (protocol.JobResult, error) {
	var result protocol.JobResult
	if _, err := ValidateProbe(protocol.ProbeParams{Source: p.Source}); err != nil {
		return result, err
	}
	if p.Format == "" || utf8.RuneCountInString(p.Format) > 200 || strings.HasPrefix(p.Format, "-") || strings.ContainsRune(p.Format, 0) {
		return result, protocol.Fail("bad_request", "invalid format selector")
	}
	var options protocol.JobOptions
	if p.Options != nil {
		options = *p.Options
		if options.FileName != nil {
			name := *options.FileName
			if name == "" || utf8.RuneCountInString(name) > 300 || strings.ContainsRune(name, 0) {
				return result, protocol.Fail("bad_request", "fileName must contain 1 to 300 characters and no NUL")
			}
		}
		if err := validatePlaylistItem(options.PlaylistItem); err != nil {
			return result, err
		}
		if options.AudioOnly != "" && options.AudioOnly != "m4a" && options.AudioOnly != "mp3" {
			return result, protocol.Fail("bad_request", "audioOnly must be m4a or mp3")
		}
		for _, lang := range options.Subtitles {
			if lang == "" || strings.ContainsAny(lang, ",\x00") {
				return result, protocol.Fail("bad_request", "invalid subtitle language")
			}
		}
	}
	meta := json.RawMessage("{}")
	if len(p.Meta) != 0 {
		var compact bytes.Buffer
		if p.Meta[0] != '{' || json.Compact(&compact, p.Meta) != nil || compact.Len() > 4096 {
			return result, protocol.Fail("bad_request", "meta must be an object of at most 4 KB")
		}
		meta = compact.Bytes()
	}
	unlock, err := s.lock(ctx)
	if err != nil {
		return result, err
	}
	now := time.Now().UTC()
	job := record{Job: protocol.Job{
		ID: fmt.Sprintf("j_%016x%s", now.UnixNano(), rand.Text()), Backend: p.Backend, URL: p.URL,
		Format: p.Format, Options: options, Meta: meta, State: "queued", CreatedAt: now.Format(time.RFC3339Nano),
	}}
	err = s.write(&job)
	unlock()
	if err != nil {
		return result, err
	}
	if err := s.Schedule(ctx); err != nil {
		s.Logger.Printf("schedule after job start: %v", err)
	}
	return protocol.JobResult{Job: job.Job}, nil
}

func (s Store) Cancel(ctx context.Context, id string) (protocol.JobResult, error) {
	var result protocol.JobResult
	job, err := s.requestCancel(ctx, id)
	if err != nil {
		return result, err
	}
	if job.State == "running" {
		deadline := time.NewTimer(5 * time.Second)
		defer deadline.Stop()
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
	wait:
		for job.State == "running" {
			select {
			case <-ctx.Done():
				return result, ctx.Err()
			case <-deadline.C:
				break wait
			case <-ticker.C:
				job, err = s.read(id)
				if err != nil {
					return result, err
				}
			}
		}
	}
	if err := s.Schedule(ctx); err != nil {
		s.Logger.Printf("schedule after job cancel: %v", err)
	}
	job, err = s.read(id)
	return protocol.JobResult{Job: job.Job}, err
}

func (s Store) requestCancel(ctx context.Context, id string) (record, error) {
	unlock, err := s.lock(ctx)
	if err != nil {
		return record{}, err
	}
	defer unlock()
	job, err := s.read(id)
	if err != nil {
		return job, err
	}
	switch job.State {
	case "queued":
		job.State = "cancelled"
		err = s.write(&job)
	case "running":
		err = os.WriteFile(s.cancelPath(id), nil, 0600)
	default:
		err = protocol.Fail("bad_request", "job has already finished")
	}
	return job, err
}

func (s Store) Remove(ctx context.Context, ids []string) (protocol.RemoveResult, error) {
	result := protocol.RemoveResult{Removed: []string{}}
	unlock, err := s.lock(ctx)
	if err != nil {
		return result, err
	}
	defer unlock()
	if ids == nil {
		jobs, err := s.records()
		if err != nil {
			return result, err
		}
		for _, job := range jobs {
			if !active(job) {
				ids = append(ids, job.ID)
			}
		}
	}
	unique := make(map[string]bool)
	for _, id := range ids {
		if unique[id] {
			continue
		}
		job, err := s.read(id)
		if err != nil {
			return result, err
		}
		if active(job) {
			return result, protocol.Fail("busy", "job is queued or running: "+id)
		}
		unique[id] = true
		result.Removed = append(result.Removed, id)
	}
	for _, id := range result.Removed {
		if err := os.Remove(s.path(id)); err != nil {
			return result, err
		}
		_ = os.Remove(s.cancelPath(id))
	}
	return result, nil
}

func (s Store) Reveal(id string) error {
	job, err := s.read(id)
	if err != nil {
		return err
	}
	if job.State != "done" {
		return protocol.Fail("bad_request", "job is not done")
	}
	info, err := os.Stat(job.OutputFile)
	if errors.Is(err, os.ErrNotExist) || (err == nil && !info.Mode().IsRegular()) {
		return protocol.Fail("not_found", "output file not found")
	}
	if err != nil {
		return err
	}
	dir, err := windows.GetWindowsDirectory()
	if err != nil {
		return err
	}
	exe := filepath.Join(dir, "explorer.exe")
	cmd := exec.Command(exe)
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: windows.EscapeArg(exe) + " /select," + windows.EscapeArg(job.OutputFile)}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func (s Store) Watcher(emit func(protocol.JobResult)) func(context.Context) {
	seen := make(map[string]string)
	if jobs, err := s.records(); err == nil {
		for _, job := range jobs {
			seen[job.ID] = job.UpdatedAt
		}
	} else {
		s.Logger.Printf("read initial job records: %v", err)
	}
	return func(ctx context.Context) { s.watch(ctx, seen, emit) }
}

func (s Store) watch(ctx context.Context, seen map[string]string, emit func(protocol.JobResult)) {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			records, err := s.records()
			if err != nil {
				s.Logger.Printf("watch job records: %v", err)
				continue
			}
			next := make(map[string]string, len(records))
			for _, job := range records {
				if job.State == "running" && job.RunnerPID == 0 {
					continue
				}
				if job.UpdatedAt != seen[job.ID] {
					emit(protocol.JobResult{Job: job.Job})
				}
				next[job.ID] = job.UpdatedAt
			}
			seen = next
		}
	}
}

// BackendEnv is the environment given to backends for probes and downloads.
// A missing CA bundle is logged and left empty; tools then use their own.
func (s Store) BackendEnv(downloadDir string) backends.Env {
	env := backends.Env{ComponentDir: s.Components.ComponentDir, DownloadDir: downloadDir}
	bundle, err := certs.RootBundle(s.Dir.CABundle(), 24*time.Hour)
	if err != nil {
		if s.Logger != nil {
			s.Logger.Printf("export Windows root certificates: %v", err)
		}
		return env
	}
	env.CABundle = bundle
	return env
}
