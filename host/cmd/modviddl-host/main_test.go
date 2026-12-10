package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/nm"
	"modviddl/host/internal/protocol"
)

func TestBuiltHost(t *testing.T) {
	if os.Getenv("MODVIDDL_SMOKE") != "1" {
		t.Skip("set MODVIDDL_SMOKE=1 after running build.ps1")
	}

	exe, err := filepath.Abs("../../build/modviddl-host.exe")
	if err != nil {
		t.Fatal(err)
	}
	hello, err := os.ReadFile("../../../protocol/fixtures/hello.request.json")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "chrome-extension://"+buildinfo.ExtensionID+"/")
	cmd.Dir = t.TempDir()
	cmd.Env = append(os.Environ(), "MODVIDDL_DATA_DIR="+cmd.Dir)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			cancel()
			_ = cmd.Wait()
		}
	}()

	if err := nm.Write(stdin, hello); err != nil {
		t.Fatal(err)
	}
	reply, err := nm.Read(stdout)
	if err != nil {
		t.Fatal(err)
	}
	var response struct {
		ProtocolVersion int                  `json:"protocolVersion"`
		ID              string               `json:"id"`
		Type            string               `json:"type"`
		OK              bool                 `json:"ok"`
		Result          protocol.HelloResult `json:"result"`
		Error           *protocol.ErrorInfo  `json:"error"`
	}
	if err := json.Unmarshal(reply, &response); err != nil {
		t.Fatal(err)
	}
	result := response.Result
	if response.ProtocolVersion != 0 || response.ID != "1" || response.Type != "hello" || !response.OK || response.Error != nil ||
		result.HostVersion != "0.1.0" || result.ProtocolVersion != 0 || result.OS != "windows" ||
		len(result.Components) != 3 || len(result.Backends) == 0 {
		t.Fatalf("invalid hello response: %s", reply)
	}
	if err := stdin.Close(); err != nil {
		t.Fatal(err)
	}
	if extra, err := io.ReadAll(stdout); err != nil || len(extra) != 0 {
		t.Fatalf("unexpected trailing stdout %q, error %v", extra, err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatalf("host exit: %v; stderr: %s", err, &stderr)
	}
	if stderr.Len() != 0 {
		t.Fatalf("unexpected stderr: %s", &stderr)
	}
}
