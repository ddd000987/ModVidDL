//go:build fake

package fake

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"modviddl/host/internal/backendapi"
	"modviddl/host/internal/protocol"
)

type Backend struct{}

func (Backend) ID() string           { return "fake" }
func (Backend) Components() []string { return []string{} }

func (Backend) Probe(context.Context, backendapi.Env, protocol.ProbeParams) (protocol.ProbeResult, error) {
	return protocol.ProbeResult{Title: "Fake video", Formats: []protocol.Format{{ID: "fake", Ext: "bin", Kind: "av"}}, Subtitles: []protocol.Subtitle{}}, nil
}

func (Backend) Download(ctx context.Context, env backendapi.Env, job protocol.Job, report func(backendapi.Update)) (string, error) {
	parsed, err := url.Parse(job.URL)
	if err != nil {
		return "", err
	}
	query := parsed.Query()
	duration := 3 * time.Second
	if value := query.Get("seconds"); value != "" {
		seconds, err := strconv.ParseFloat(value, 64)
		if err != nil || !(seconds >= 0.001 && seconds < float64(int64(1<<63-1))/float64(time.Second)) {
			return "", errors.New("invalid fake duration")
		}
		duration = time.Duration(seconds * float64(time.Second))
	}
	name := "fake-" + job.ID + ".bin"
	if query.Get("sameName") == "1" {
		name = "shared.bin"
	}
	path := filepath.Join(env.DownloadDir, name)
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return "", err
	}
	defer file.Close()
	if strings.Contains(job.URL, "fail") {
		if _, err := file.Write([]byte("partial")); err != nil {
			return "", err
		}
		return "", errors.New("fake download failed")
	}
	report(backendapi.Update{Title: "Fake video"})
	const chunks = 16
	ticker := time.NewTicker(duration / chunks)
	defer ticker.Stop()
	var fill byte
	if content := query.Get("content"); content != "" {
		fill = content[0]
	}
	data := bytes.Repeat([]byte{fill}, (1<<20)/chunks)
	for chunk := 1; chunk <= chunks; chunk++ {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-ticker.C:
		}
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if _, err := file.Write(data); err != nil {
			return "", err
		}
		downloaded, total := int64(chunk*len(data)), int64(chunks*len(data))
		percent := 100 * float64(chunk) / chunks
		report(backendapi.Update{Progress: &protocol.Progress{Phase: "download", Percent: &percent, DownloadedBytes: &downloaded, TotalBytes: &total}})
	}
	if err := file.Close(); err != nil {
		return "", err
	}
	if query.Get("sideFile") == "1" {
		subtitles := strings.TrimSuffix(path, ".bin") + ".vtt"
		if err := os.WriteFile(subtitles, []byte("WEBVTT\n\n"+query.Get("content")+"\n"), 0644); err != nil {
			return "", err
		}
	}
	return path, nil
}
