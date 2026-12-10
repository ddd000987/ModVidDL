package main

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/components"
	"modviddl/host/internal/config"
	"modviddl/host/internal/jobs"
	"modviddl/host/internal/nm"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

func buildFakeHost(t *testing.T) string {
	t.Helper()
	hostDir, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(t.TempDir(), "modviddl-host.exe")
	build := exec.CommandContext(t.Context(), "go", "build", "-tags", "fake", "-o", exe, "./cmd/modviddl-host")
	build.Dir = hostDir
	build.Env = append(os.Environ(), "GOCACHE="+filepath.Join(hostDir, ".gocache"), "GOPROXY=off", "GOFLAGS=-mod=mod")
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build fake host: %v\n%s", err, output)
	}
	return exe
}

func testJobs(t *testing.T, exe string, maxConcurrent int) jobs.Store {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("MODVIDDL_DATA_DIR", dir)
	store := jobs.Store{
		Dir: paths.DataDir(dir), Config: config.Store{Dir: paths.DataDir(dir)}, Components: components.Manager{Dir: paths.DataDir(dir)},
		Executable: exe, Logger: log.New(io.Discard, "", 0),
	}
	downloads := filepath.Join(dir, "downloads")
	if _, err := store.Config.Set(t.Context(), protocol.ConfigPatch{DownloadDir: &downloads, MaxConcurrent: &maxConcurrent}); err != nil {
		t.Fatal(err)
	}
	return store
}

func findJob(t *testing.T, store jobs.Store, id string) protocol.Job {
	t.Helper()
	result, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	for _, job := range result.Jobs {
		if job.ID == id {
			return job
		}
	}
	t.Fatalf("job %s is missing", id)
	return protocol.Job{}
}

func waitJob(t *testing.T, store jobs.Store, id, state string) protocol.Job {
	t.Helper()
	until := time.Now().Add(10 * time.Second)
	for {
		job := findJob(t, store, id)
		if job.State == state {
			return job
		}
		if job.State == "done" || job.State == "cancelled" || job.State == "error" || time.Now().After(until) {
			logs, _ := os.ReadFile(filepath.Join(store.Dir.Logs(), "host.log"))
			t.Fatalf("job %s = %s, want %s; error: %+v; host log: %s", id, job.State, state, job.Error, logs)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func assertFakeOutput(t *testing.T, job protocol.Job) {
	t.Helper()
	if !filepath.IsAbs(job.OutputFile) || filepath.Base(job.OutputFile) != "fake-"+job.ID+".bin" {
		t.Fatalf("output file: %q", job.OutputFile)
	}
	info, err := os.Stat(job.OutputFile)
	if err != nil {
		t.Fatal(err)
	}
	if info.Size() != 1<<20 {
		t.Fatalf("output size: %d", info.Size())
	}
}

func TestDetachedJobIntegration(t *testing.T) {
	if os.Getenv("MODVIDDL_INTEGRATION") != "1" {
		t.Skip("set MODVIDDL_INTEGRATION=1")
	}
	exe := buildFakeHost(t)
	t.Run("kill_host", func(t *testing.T) { detachedJob(t, exe, false) })
	t.Run("close_kill_on_close_job", func(t *testing.T) { detachedJob(t, exe, true) })
}

func detachedJob(t *testing.T, exe string, inJobObject bool) {
	store := testJobs(t, exe, 1)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "chrome-extension://"+buildinfo.ExtensionID+"/")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			cancel()
			_ = cmd.Wait()
		}
	}()
	var jobObject windows.Handle
	if inJobObject {
		jobObject = putHostInJobObject(t, cmd.Process.Pid)
		defer func() {
			if jobObject != 0 {
				_ = windows.CloseHandle(jobObject)
			}
		}()
	}
	request := []byte(`{"protocolVersion":0,"id":"1","type":"job.start","params":{"backend":"fake","url":"https://example.com/video?seconds=4","format":"fake"}}`)
	if err := nm.Write(stdin, request); err != nil {
		t.Fatal(err)
	}
	var id string
	seenProgress := false
	for id == "" || !seenProgress {
		frame, err := nm.Read(stdout)
		if err != nil {
			t.Fatal(err)
		}
		var envelope struct {
			ID     string             `json:"id"`
			OK     bool               `json:"ok"`
			Event  string             `json:"event"`
			Result protocol.JobResult `json:"result"`
			Data   protocol.JobResult `json:"data"`
		}
		if err := json.Unmarshal(frame, &envelope); err != nil {
			t.Fatal(err)
		}
		if envelope.ID == "1" {
			if !envelope.OK || envelope.Result.Job.State != "queued" {
				t.Fatalf("start response: %s", frame)
			}
			id = envelope.Result.Job.ID
		}
		if envelope.Event == "job.updated" && envelope.Data.Job.State == "running" && envelope.Data.Job.Progress != nil {
			seenProgress = true
		}
	}
	var record struct {
		RunnerPID uint32 `json:"runnerPid"`
	}
	if err := statefile.Read(filepath.Join(store.Dir.Jobs(), id+".json"), &record); err != nil {
		t.Fatal(err)
	}
	runner, err := windows.OpenProcess(windows.SYNCHRONIZE, false, record.RunnerPID)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(runner)

	if inJobObject {
		if err := windows.CloseHandle(jobObject); err != nil {
			t.Fatal(err)
		}
		jobObject = 0
	} else if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	waitStart := time.Now()
	exitErr := cmd.Wait()
	if time.Since(waitStart) > 3*time.Second || (!inJobObject && exitErr == nil) {
		t.Fatalf("host did not terminate as expected: %v", exitErr)
	}
	assertFakeOutput(t, waitJob(t, store, id, "done"))
	if result, err := windows.WaitForSingleObject(runner, 3000); err != nil || result != windows.WAIT_OBJECT_0 {
		t.Fatalf("runner did not exit after finishing: %d, %v", result, err)
	}
}

func putHostInJobObject(t *testing.T, pid int) windows.Handle {
	t.Helper()
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	success := false
	defer func() {
		if !success {
			_ = windows.CloseHandle(job)
		}
	}()
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		t.Fatal(err)
	}
	process, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(process)
	if err := windows.AssignProcessToJobObject(job, process); err != nil {
		t.Fatal(err)
	}
	success = true
	return job
}
