package procutil

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

const helperMode = "MODVIDDL_PROCUTIL_TEST"

func TestManagedProcess(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	env := append(os.Environ(), helperMode+"=capture")
	args := []string{"-test.run=^TestProcessHelper$", "--", "a space", `a"quote`, `C:\path with space\`}
	if err := Run(t.Context(), exe, args, env, &stdout, &stderr); err != nil {
		t.Fatal(err)
	}
	if stdout.String() != "a space|a\"quote|C:\\path with space\\" || stderr.String() != "stderr" {
		t.Fatalf("captured stdout %q, stderr %q", stdout.String(), stderr.String())
	}
}

func TestManagedProcessCancelsTree(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	stdout := make(pidWriter, 1)
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, exe, []string{"-test.run=^TestProcessHelper$"}, append(os.Environ(), helperMode+"=tree"), stdout, io.Discard)
	}()
	var pid uint32
	select {
	case pid = <-stdout:
	case err := <-done:
		t.Fatalf("tool exited before starting child: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	child, err := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(child)
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("tool cancellation: %v", err)
	}
	result, err := windows.WaitForSingleObject(child, 2000)
	if err != nil || result != windows.WAIT_OBJECT_0 {
		t.Fatalf("descendant survived cancellation: %d, %v", result, err)
	}
}

type pidWriter chan uint32

func (w pidWriter) Write(data []byte) (int, error) {
	pid, err := strconv.ParseUint(strings.TrimSpace(string(data)), 10, 32)
	if err != nil {
		return 0, err
	}
	w <- uint32(pid)
	return len(data), nil
}

func TestProcessHelper(t *testing.T) {
	switch os.Getenv(helperMode) {
	case "capture":
		fmt.Fprint(os.Stdout, strings.Join(os.Args[3:], "|"))
		fmt.Fprint(os.Stderr, "stderr")
		os.Exit(0)
	case "tree":
		exe, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		child := exec.Command(exe, "-test.run=^TestProcessHelper$")
		child.Env = append(os.Environ(), helperMode+"=child")
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		fmt.Fprintln(os.Stdout, child.Process.Pid)
		_ = child.Wait()
	case "child":
		time.Sleep(20 * time.Second)
	}
}
