package components

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

type descriptor struct {
	id, repo, release, asset, sums, exe string
	archive                             bool
}

var descriptors = []descriptor{
	{id: "yt-dlp", repo: "yt-dlp/yt-dlp", release: "latest", asset: "yt-dlp.exe", sums: "SHA2-256SUMS", exe: "yt-dlp.exe"},
	{id: "ffmpeg", repo: "yt-dlp/FFmpeg-Builds", release: "tags/latest", asset: "ffmpeg-master-latest-win64-gpl-shared.zip", sums: "checksums.sha256", exe: "ffmpeg.exe", archive: true},
	{id: "deno", repo: "denoland/deno", release: "latest", asset: "deno-x86_64-pc-windows-msvc.zip", sums: "deno-x86_64-pc-windows-msvc.zip.sha256sum", exe: "deno.exe", archive: true},
}

type installed struct {
	Version     string `json:"version"`
	SHA256      string `json:"sha256"`
	SizeBytes   int64  `json:"sizeBytes"`
	InstalledAt string `json:"installedAt"`
}

type Manager struct {
	Dir                  paths.DataDir
	APIBase              string
	AllowedDownloadHosts []string
	Client               *http.Client
}

func (m Manager) read() (map[string]installed, error) {
	records := make(map[string]installed)
	err := statefile.Read(m.Dir.Components(), &records)
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if records == nil {
		records = make(map[string]installed)
	}
	return records, err
}

func (m Manager) ComponentDir(id string) string { return filepath.Join(m.Dir.Bin(), id) }

func (m Manager) status(records map[string]installed) protocol.ComponentResult {
	result := protocol.ComponentResult{Components: make([]protocol.ComponentStatus, 0, len(descriptors))}
	for _, descriptor := range descriptors {
		status := protocol.ComponentStatus{ID: descriptor.id}
		if record, ok := records[descriptor.id]; ok {
			status.Installed, status.Version, status.SizeBytes = true, record.Version, &record.SizeBytes
		}
		result.Components = append(result.Components, status)
	}
	return result
}

func (m Manager) Status() (protocol.ComponentResult, error) {
	records, err := m.read()
	return m.status(records), err
}

func (m Manager) Check(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	unlock, err := m.lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	records, err := m.read()
	if err != nil {
		return err
	}
	for _, id := range ids {
		index := slices.IndexFunc(descriptors, func(d descriptor) bool { return d.id == id })
		if index < 0 || !m.present(descriptors[index], records) {
			return protocol.Fail("component_missing", "missing component: "+id)
		}
	}
	return nil
}

func (m Manager) present(d descriptor, records map[string]installed) bool {
	if _, ok := records[d.id]; !ok {
		return false
	}
	info, err := os.Stat(filepath.Join(m.ComponentDir(d.id), d.exe))
	return err == nil && info.Mode().IsRegular()
}

func (m Manager) lock(ctx context.Context) (func(), error) {
	return statefile.Lock(ctx, m.Dir.Components()+".lock")
}

func (m Manager) Ensure(ctx context.Context, ids []string, report func(protocol.ComponentProgress)) (protocol.ComponentResult, error) {
	result, err := m.refresh(ctx, ids, true, report)
	return result.ComponentResult, err
}

func (m Manager) Update(ctx context.Context, ids []string, report func(protocol.ComponentProgress)) (protocol.UpdateResult, error) {
	return m.refresh(ctx, ids, false, report)
}

func (m Manager) refresh(ctx context.Context, ids []string, ensure bool, report func(protocol.ComponentProgress)) (protocol.UpdateResult, error) {
	var result protocol.UpdateResult
	result.Updated = []protocol.ComponentUpdate{}
	for _, id := range ids {
		if !slices.ContainsFunc(descriptors, func(d descriptor) bool { return d.id == id }) {
			return result, protocol.Fail("bad_request", "unknown component: "+id)
		}
	}
	unlock, err := m.lock(ctx)
	if err != nil {
		return result, err
	}
	defer unlock()
	records, err := m.read()
	if err != nil {
		return result, err
	}

	for _, d := range descriptors {
		previous, hasRecord := records[d.id]
		present := m.present(d, records)
		selected := slices.Contains(ids, d.id) || (!ensure && ids == nil && hasRecord)
		if !selected || (ensure && present) || (!ensure && !hasRecord) {
			continue
		}
		release, err := m.lookup(ctx, d)
		if err != nil {
			return result, err
		}
		if !ensure && strings.EqualFold(release.sum, previous.SHA256) {
			continue
		}
		if err := m.install(ctx, d, release, records, report); err != nil {
			return result, err
		}
		if !ensure {
			result.Updated = append(result.Updated, protocol.ComponentUpdate{ID: d.id, From: previous.Version, To: release.version})
		}
	}
	result.ComponentResult = m.status(records)
	return result, nil
}

// Prune holds the component lock before acquiring the idle jobs guard.
func (m Manager) Prune(ctx context.Context, keep []string, lockIdle func(context.Context) (func(), error)) (protocol.PruneResult, error) {
	result := protocol.PruneResult{RemoveResult: protocol.RemoveResult{Removed: []string{}}}
	unlock, err := m.lock(ctx)
	if err != nil {
		return result, err
	}
	defer unlock()
	releaseIdle, err := lockIdle(ctx)
	if err != nil {
		return result, err
	}
	defer releaseIdle()
	records, err := m.read()
	if err != nil {
		return result, err
	}

	for _, d := range descriptors {
		record, ok := records[d.id]
		if !ok || slices.Contains(keep, d.id) {
			continue
		}
		staging, err := m.stage()
		if err != nil {
			return result, err
		}
		err = func() error {
			cleanupStage := true
			defer func() {
				if cleanupStage {
					_ = os.RemoveAll(staging)
				}
			}()
			target := m.ComponentDir(d.id)
			backup := filepath.Join(staging, "old")
			err := os.Rename(target, backup)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			moved := err == nil
			delete(records, d.id)
			if err := statefile.Write(m.Dir.Components(), records); err != nil {
				records[d.id] = record
				if moved {
					if restoreErr := os.Rename(backup, target); restoreErr != nil {
						cleanupStage = false
						return errors.Join(err, fmt.Errorf("could not restore %s from %s: %w", d.id, backup, restoreErr))
					}
				}
				return err
			}
			return nil
		}()
		m.cleanStageRoot()
		if err != nil {
			return result, err
		}
		result.Removed = append(result.Removed, d.id)
	}
	result.ComponentResult = m.status(records)
	return result, nil
}

func (m Manager) stage() (string, error) {
	root := filepath.Join(m.Dir.Bin(), ".tmp")
	if err := os.MkdirAll(root, 0755); err != nil {
		return "", err
	}
	return os.MkdirTemp(root, "component-*")
}

func (m Manager) cleanStageRoot() { _ = os.Remove(filepath.Join(m.Dir.Bin(), ".tmp")) }

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
