package components

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

type asset struct {
	Name      string    `json:"name"`
	URL       string    `json:"browser_download_url"`
	Size      int64     `json:"size"`
	UpdatedAt time.Time `json:"updated_at"`
}

type remote struct {
	asset
	version, sum string
}

func (m Manager) lookup(ctx context.Context, d descriptor) (remote, error) {
	base := m.APIBase
	if base == "" {
		base = "https://api.github.com"
	}
	body, err := m.get(ctx, strings.TrimRight(base, "/")+"/repos/"+d.repo+"/releases/"+d.release, false)
	if err != nil {
		return remote{}, err
	}
	defer body.Close()
	var release struct {
		Tag    string  `json:"tag_name"`
		Assets []asset `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(body, 16<<20)).Decode(&release); err != nil {
		return remote{}, network(err)
	}
	var payload, sums asset
	for _, item := range release.Assets {
		switch item.Name {
		case d.asset:
			payload = item
		case d.sums:
			sums = item
		}
	}
	if payload.URL == "" || sums.URL == "" {
		return remote{}, network(fmt.Errorf("release assets missing for %s", d.id))
	}
	version := release.Tag
	if d.release == "tags/latest" {
		if payload.UpdatedAt.IsZero() {
			return remote{}, network(errors.New("release asset missing updated_at"))
		}
		version = payload.UpdatedAt.UTC().Format(time.DateOnly)
	}
	if version == "" {
		return remote{}, network(errors.New("release missing tag_name"))
	}

	checksums, err := m.get(ctx, sums.URL, true)
	if err != nil {
		return remote{}, err
	}
	defer checksums.Close()
	const limit = 1 << 20
	data, err := io.ReadAll(io.LimitReader(checksums, limit+1))
	if err != nil {
		return remote{}, network(err)
	}
	if len(data) > limit {
		return remote{}, network(errors.New("checksum file is too large"))
	}
	sum, err := checksum(string(data), d.asset)
	if err != nil {
		return remote{}, network(err)
	}
	return remote{asset: payload, version: version, sum: sum}, nil
}

var hexToken = regexp.MustCompile(`(?i)^[0-9a-f]{64}$`)

func checksum(data, name string) (string, error) {
	var all, named []string
	hasNamedLine := false
	for _, line := range strings.Split(data, "\n") {
		namesAsset := false
		fields := strings.Fields(line)
		for _, field := range fields {
			namesAsset = namesAsset || strings.Trim(field, "*\"'()") == name
		}
		hasNamedLine = hasNamedLine || namesAsset
		for _, field := range fields {
			if !hexToken.MatchString(field) {
				continue
			}
			all = append(all, field)
			if namesAsset {
				named = append(named, field)
			}
		}
	}
	if hasNamedLine {
		all = named
	}
	if len(all) != 1 {
		return "", fmt.Errorf("expected one published SHA-256 for %s", name)
	}
	return strings.ToLower(all[0]), nil
}

func (m Manager) allowed(target *url.URL) bool {
	if target.Scheme != "https" || target.User != nil || target.Hostname() == "" {
		return false
	}
	host := strings.ToLower(target.Hostname())
	if host == "github.com" || strings.HasSuffix(host, ".githubusercontent.com") {
		return true
	}
	for _, suffix := range m.AllowedDownloadHosts {
		suffix = strings.TrimPrefix(strings.ToLower(suffix), ".")
		if suffix != "" && (host == suffix || strings.HasSuffix(host, "."+suffix)) {
			return true
		}
	}
	return false
}

func (m Manager) get(ctx context.Context, address string, download bool) (io.ReadCloser, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, network(err)
	}
	if request.URL.Scheme != "https" || request.URL.User != nil || (download && !m.allowed(request.URL)) {
		return nil, network(fmt.Errorf("disallowed URL: %s", request.URL.Redacted()))
	}
	request.Header.Set("User-Agent", "ModVidDL-Host/"+buildinfo.Version)
	client := *http.DefaultClient
	if m.Client != nil {
		client = *m.Client
	}
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 || !m.allowed(req.URL) {
			return fmt.Errorf("disallowed redirect: %s", req.URL.Redacted())
		}
		return nil
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, network(err)
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		return nil, network(fmt.Errorf("HTTP %s for %s", response.Status, request.URL.Redacted()))
	}
	return response.Body, nil
}

func network(err error) error { return protocol.Fail("network", err.Error()) }

type progress struct {
	id              string
	total, received int64
	last            time.Time
	report          func(protocol.ComponentProgress)
}

const progressInterval = 250 * time.Millisecond

func (p *progress) phase(ctx context.Context, phase string) {
	if p.report == nil {
		return
	}
	if delay := time.Until(p.last.Add(progressInterval)); delay > 0 {
		timer := time.NewTimer(delay)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return
		}
	}
	if ctx.Err() != nil {
		return
	}
	p.emit(phase)
}

func (p *progress) emit(phase string) {
	p.last = time.Now()
	event := protocol.ComponentProgress{ID: p.id, Phase: phase}
	if phase == "download" {
		received, total := p.received, p.total
		event.ReceivedBytes, event.TotalBytes = &received, &total
	}
	p.report(event)
}

func (p *progress) Write(data []byte) (int, error) {
	p.received += int64(len(data))
	if p.report != nil && time.Since(p.last) >= progressInterval {
		p.emit("download")
	}
	return len(data), nil
}

func (m Manager) install(ctx context.Context, d descriptor, release remote, records map[string]installed, report func(protocol.ComponentProgress)) error {
	stage, err := m.stage()
	if err != nil {
		return err
	}
	defer m.cleanStageRoot()
	cleanupStage := true
	defer func() {
		if cleanupStage {
			_ = os.RemoveAll(stage)
		}
	}()
	payload := filepath.Join(stage, "download")
	p := &progress{id: d.id, total: release.Size, report: report}
	hash, err := m.fetch(ctx, release.URL, payload, p)
	if err != nil {
		return err
	}
	p.phase(ctx, "verify")
	if !strings.EqualFold(hash, release.sum) {
		return protocol.Fail("checksum_mismatch", "SHA-256 mismatch for "+d.asset)
	}
	p.phase(ctx, "extract")
	if err := ctx.Err(); err != nil {
		return err
	}
	next := filepath.Join(stage, "new")
	if err := os.Mkdir(next, 0755); err != nil {
		return err
	}
	size, err := unpack(ctx, d, payload, next)
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	target, backup := m.ComponentDir(d.id), filepath.Join(stage, "old")
	err = os.Rename(target, backup)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	hadOld := err == nil
	restore := func(err error) error {
		if hadOld {
			if restoreErr := os.Rename(backup, target); restoreErr != nil {
				cleanupStage = false
				return errors.Join(err, fmt.Errorf("could not restore %s from %s: %w", d.id, backup, restoreErr))
			}
		}
		return err
	}
	if err := os.Rename(next, target); err != nil {
		return restore(err)
	}
	records[d.id] = installed{Version: release.version, SHA256: hash, SizeBytes: size, InstalledAt: now()}
	if err := statefile.Write(m.Dir.Components(), records); err != nil {
		if moveErr := os.Rename(target, next); moveErr != nil {
			cleanupStage = false
			return errors.Join(err, moveErr)
		}
		return restore(err)
	}
	p.phase(ctx, "done")
	return nil
}

func (m Manager) fetch(ctx context.Context, address, path string, p *progress) (string, error) {
	p.phase(ctx, "download")
	body, err := m.get(ctx, address, true)
	if err != nil {
		return "", err
	}
	defer body.Close()
	file, err := os.Create(path)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	_, copyErr := io.Copy(io.MultiWriter(file, hash, p), body)
	closeErr := file.Close()
	if copyErr != nil {
		return "", network(copyErr)
	}
	return hex.EncodeToString(hash.Sum(nil)), closeErr
}

func unpack(ctx context.Context, d descriptor, payload, target string) (int64, error) {
	if !d.archive {
		info, err := os.Stat(payload)
		if err != nil {
			return 0, err
		}
		return info.Size(), os.Rename(payload, filepath.Join(target, d.exe))
	}
	archive, err := zip.OpenReader(payload)
	if err != nil {
		return 0, err
	}
	defer archive.Close()
	var size int64
	foundExe := false
	for _, entry := range archive.File {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		if !entry.Mode().IsRegular() {
			continue
		}
		parts := strings.Split(entry.Name, "/")
		name := parts[len(parts)-1]
		if d.id == "ffmpeg" {
			if len(parts) < 3 {
				continue
			}
			bin := false
			for _, part := range parts[1 : len(parts)-1] {
				bin = bin || part == "bin"
			}
			if !bin {
				continue
			}
		} else if name != d.exe {
			continue
		}
		if !filepath.IsLocal(name) || filepath.Base(name) != name || strings.ContainsAny(name, `\/:*?"<>|`) || strings.TrimRight(name, ". ") != name {
			return 0, fmt.Errorf("unsafe archive file name: %q", name)
		}
		count, err := extractFile(ctx, entry, filepath.Join(target, name))
		if err != nil {
			return 0, err
		}
		size += count
		foundExe = foundExe || strings.EqualFold(name, d.exe)
	}
	if !foundExe {
		return 0, fmt.Errorf("archive did not contain %s", d.exe)
	}
	return size, nil
}

type contextReader struct {
	context.Context
	io.Reader
}

func (r contextReader) Read(data []byte) (int, error) {
	if err := r.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(data)
}

func extractFile(ctx context.Context, entry *zip.File, path string) (int64, error) {
	source, err := entry.Open()
	if err != nil {
		return 0, err
	}
	defer source.Close()
	output, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		return 0, err
	}
	size, err := io.Copy(output, contextReader{ctx, source})
	return size, errors.Join(err, output.Close())
}
