//go:build fake

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
	"modviddl/host/internal/jobs"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

func TestFakeJobs(t *testing.T) {
	exe := buildFakeHost(t)
	t.Run("queue", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		first := startFake(t, store, "https://example.com/video?seconds=2")
		second := startFake(t, store, "https://example.com/video?seconds=0.3")
		if got := findJob(t, store, first.ID); got.State != "running" {
			t.Fatalf("first job: %+v", got)
		}
		if got := findJob(t, store, second.ID); got.State != "queued" {
			t.Fatalf("second job: %+v", got)
		}
		list, err := store.List()
		if err != nil || len(list.Jobs) != 2 || list.Jobs[0].ID != second.ID {
			t.Fatalf("job order: %+v, %v", list, err)
		}
		first = waitJob(t, store, first.ID, "done")
		second = waitJob(t, store, second.ID, "done")
		assertFakeOutput(t, first)
		assertFakeOutput(t, second)
		removed, err := store.Remove(t.Context(), nil)
		if err != nil || len(removed.Removed) != 2 {
			t.Fatalf("remove: %+v, %v", removed, err)
		}
		assertFakeOutput(t, first)
		assertFakeOutput(t, second)
	})
	t.Run("publish_colliding_outputs_and_subtitles", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		// Exercise publication with full paths beyond the legacy Windows limit.
		dir := filepath.Join(string(store.Dir), strings.Repeat("x", 175), "downloads")
		if _, err := store.Config.Set(t.Context(), protocol.ConfigPatch{DownloadDir: &dir}); err != nil {
			t.Fatal(err)
		}
		first := startFake(t, store, "https://example.com/video?seconds=0.3&sameName=1&sideFile=1&content=A")
		first = waitJob(t, store, first.ID, "done")
		if first.OutputFile != filepath.Join(dir, "shared.bin") {
			t.Fatalf("first output path: %q", first.OutputFile)
		}
		assertFileContent(t, first.OutputFile, bytes.Repeat([]byte("A"), 1<<20))
		assertNoStaging(t, dir)
		second := startFake(t, store, "https://example.com/video?seconds=0.3&sameName=1&sideFile=1&content=B")
		second = waitJob(t, store, second.ID, "done")
		if second.OutputFile != filepath.Join(dir, "shared (1).bin") {
			t.Fatalf("second output path: %q", second.OutputFile)
		}
		assertFileContent(t, first.OutputFile, bytes.Repeat([]byte("A"), 1<<20))
		assertFileContent(t, second.OutputFile, bytes.Repeat([]byte("B"), 1<<20))
		assertFileContent(t, filepath.Join(dir, "shared.vtt"), []byte("WEBVTT\n\nA\n"))
		assertFileContent(t, filepath.Join(dir, "shared (1).vtt"), []byte("WEBVTT\n\nB\n"))
		assertNoStaging(t, dir)
	})
	t.Run("failed_move_preserves_published_and_staged_files", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		dir := filepath.Join(string(store.Dir), "downloads")
		job := startFake(t, store, "https://example.com/video?seconds=2&sameName=1")
		work := waitForStagedFile(t, dir, job.ID, "shared.bin")
		blocked := filepath.Join(work, "z-locked.vtt")
		content := []byte("subtitle awaiting publication")
		if err := os.WriteFile(blocked, content, 0644); err != nil {
			t.Fatal(err)
		}
		name, err := windows.UTF16PtrFromString(blocked)
		if err != nil {
			t.Fatal(err)
		}
		// Denying delete sharing prevents a rename of this file.
		handle, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, 0, 0)
		if err != nil {
			t.Fatal(err)
		}
		defer windows.CloseHandle(handle)
		job = waitJob(t, store, job.ID, "error")
		if job.Error == nil || job.Error.Code != "internal" || !strings.Contains(job.Error.Message, work) || job.OutputFile != "" {
			t.Fatalf("publication failure: %+v, error: %+v", job, job.Error)
		}
		assertFileContent(t, filepath.Join(dir, "shared.bin"), make([]byte, 1<<20))
		assertFileContent(t, blocked, content)
		if _, err := os.Stat(filepath.Join(dir, "z-locked.vtt")); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("unexpected final subtitle: %v", err)
		}
	})
	t.Run("cancel_and_busy", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		dir := filepath.Join(string(store.Dir), "downloads")
		sentinel := filepath.Join(dir, "shared.bin")
		if err := os.WriteFile(sentinel, []byte("finished video"), 0644); err != nil {
			t.Fatal(err)
		}
		running := startFake(t, store, "https://example.com/video?seconds=10&sameName=1")
		waitForStagedFile(t, dir, running.ID, "shared.bin")
		queued := startFake(t, store, "https://example.com/video?seconds=10")
		_, err := store.Remove(t.Context(), []string{queued.ID})
		checkJobError(t, err, "busy")
		_, err = store.Components.Prune(t.Context(), nil, store.LockIdle)
		checkJobError(t, err, "busy")
		for _, job := range []protocol.Job{queued, running} {
			result, err := store.Cancel(t.Context(), job.ID)
			if err != nil || result.Job.State != "cancelled" {
				t.Fatalf("cancel: %+v, %v", result, err)
			}
			_, err = store.Cancel(t.Context(), job.ID)
			checkJobError(t, err, "bad_request")
		}
		assertNoStaging(t, dir)
		assertFileContent(t, sentinel, []byte("finished video"))
		if _, err := store.Components.Prune(t.Context(), nil, store.LockIdle); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("runner_lost", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		if err := os.MkdirAll(store.Dir.Jobs(), 0755); err != nil {
			t.Fatal(err)
		}
		stamp := time.Now().UTC().Format(time.RFC3339Nano)
		job := struct {
			protocol.Job
			RunnerPID int `json:"runnerPid"`
		}{Job: protocol.Job{ID: "j_lost", State: "running", CreatedAt: stamp, UpdatedAt: stamp, Meta: json.RawMessage("{}")}, RunnerPID: 2147483647}
		if err := statefile.Write(filepath.Join(store.Dir.Jobs(), job.ID+".json"), job); err != nil {
			t.Fatal(err)
		}
		cfg, err := store.Config.Get()
		if err != nil {
			t.Fatal(err)
		}
		work := filepath.Join(cfg.DownloadDir, ".modviddl-tmp", job.ID)
		if err := os.MkdirAll(work, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(work, "video.part"), []byte("partial"), 0644); err != nil {
			t.Fatal(err)
		}
		if err := store.Schedule(t.Context()); err != nil {
			t.Fatal(err)
		}
		updated := waitJob(t, store, job.ID, "error")
		if updated.Error == nil || updated.Error.Code != "runner_lost" {
			t.Fatalf("lost job: %+v", updated)
		}
		if _, err := os.Stat(work); !os.IsNotExist(err) {
			t.Fatalf("work folder of lost job still exists: %v", err)
		}
	})
	t.Run("backend_failure_and_missing_component", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		dir := filepath.Join(string(store.Dir), "downloads")
		sentinel := filepath.Join(dir, "shared.bin")
		if err := os.WriteFile(sentinel, []byte("finished video"), 0644); err != nil {
			t.Fatal(err)
		}
		failed := startFake(t, store, "https://example.com/fail?sameName=1")
		failed = waitJob(t, store, failed.ID, "error")
		if failed.Error == nil || failed.Error.Code != "backend_failed" {
			t.Fatalf("failed job: %+v", failed)
		}
		assertNoStaging(t, dir)
		assertFileContent(t, sentinel, []byte("finished video"))
		missing, err := store.Start(t.Context(), protocol.StartParams{ProbeParams: protocol.ProbeParams{Backend: "yt-dlp", URL: "https://example.com/video"}, Format: "best"})
		if err != nil {
			t.Fatal(err)
		}
		job := waitJob(t, store, missing.Job.ID, "error")
		if job.Error == nil || job.Error.Code != "component_missing" {
			t.Fatalf("missing component: %+v", job)
		}
	})
	t.Run("validation", func(t *testing.T) {
		store := testJobs(t, exe, 1)
		for _, tc := range []struct{ backend, url, format, meta string }{
			{"missing", "https://example.com", "fake", ""},
			{"fake", "file:///C:/video", "fake", ""},
			{"fake", "https:///without-host", "fake", ""},
			{"fake", "https://example.com", "", ""},
			{"fake", "https://example.com", "--fake", ""},
			{"fake", "https://example.com", strings.Repeat("a", 201), ""},
			{"fake", "https://example.com", "fake", "[]"},
			{"fake", "https://example.com", "fake", `{"text":"` + strings.Repeat("x", 4096) + `"}`},
		} {
			_, err := store.Start(t.Context(), protocol.StartParams{
				ProbeParams: protocol.ProbeParams{Backend: tc.backend, URL: tc.url}, Format: tc.format, Meta: json.RawMessage(tc.meta),
			})
			checkJobError(t, err, "bad_request")
		}
	})
}

func startFake(t *testing.T, store jobs.Store, url string) protocol.Job {
	t.Helper()
	result, err := store.Start(t.Context(), protocol.StartParams{ProbeParams: protocol.ProbeParams{Backend: "fake", URL: url}, Format: "fake"})
	if err != nil || result.Job.State != "queued" {
		t.Fatalf("start: %+v, %v", result, err)
	}
	return result.Job
}

func checkJobError(t *testing.T, err error, code string) {
	t.Helper()
	var failure *protocol.ErrorInfo
	if !errors.As(err, &failure) || failure.Code != code {
		t.Fatalf("error = %v, want %s", err, code)
	}
}

func assertFileContent(t *testing.T, path string, want []byte) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("unexpected file contents at %s (%d bytes, expected %d)", path, len(got), len(want))
	}
}

func assertNoStaging(t *testing.T, downloadDir string) {
	t.Helper()
	if _, err := os.Stat(filepath.Join(downloadDir, ".modviddl-tmp")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected staging root to be removed, got %v", err)
	}
}

func waitForStagedFile(t *testing.T, downloadDir, id, filename string) string {
	t.Helper()
	root := filepath.Join(downloadDir, ".modviddl-tmp")
	work := filepath.Join(root, id)
	for until := time.Now().Add(5 * time.Second); time.Now().Before(until); {
		if _, err := os.Stat(filepath.Join(work, filename)); err == nil {
			name, err := windows.UTF16PtrFromString(root)
			if err != nil {
				t.Fatal(err)
			}
			attrs, err := windows.GetFileAttributes(name)
			if err != nil || attrs&windows.FILE_ATTRIBUTE_HIDDEN == 0 {
				t.Fatalf("staging root was not hidden: attributes %x, %v", attrs, err)
			}
			return work
		} else if !errors.Is(err, os.ErrNotExist) {
			t.Fatal(err)
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("staged file %s never appeared in %s", filename, work)
	return ""
}
