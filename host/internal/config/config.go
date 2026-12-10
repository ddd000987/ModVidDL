package config

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
	"modviddl/host/internal/statefile"
)

type Store struct{ Dir paths.DataDir }

func (s Store) Get() (protocol.Config, error) {
	var config protocol.Config
	err := statefile.Read(s.Dir.Config(), &config)
	if !errors.Is(err, os.ErrNotExist) {
		return config, err
	}
	downloads, err := windows.KnownFolderPath(windows.FOLDERID_Downloads, windows.KF_FLAG_DONT_VERIFY)
	if err != nil {
		return config, err
	}
	return protocol.Config{DownloadDir: filepath.Join(downloads, "ModVidDL"), MaxConcurrent: 2}, nil
}

func (s Store) Set(ctx context.Context, patch protocol.ConfigPatch) (protocol.Config, error) {
	var config protocol.Config
	if patch.MaxConcurrent != nil && (*patch.MaxConcurrent < 1 || *patch.MaxConcurrent > 5) {
		return config, protocol.Fail("bad_request", "maxConcurrent must be between 1 and 5")
	}
	if patch.DownloadDir != nil && !filepath.IsAbs(*patch.DownloadDir) {
		return config, protocol.Fail("bad_request", "downloadDir must be absolute")
	}
	unlock, err := statefile.Lock(ctx, s.Dir.Config()+".lock")
	if err != nil {
		return config, err
	}
	defer unlock()
	config, err = s.Get()
	if err != nil {
		return config, err
	}
	if patch.MaxConcurrent != nil {
		config.MaxConcurrent = *patch.MaxConcurrent
	}
	if patch.DownloadDir != nil {
		config.DownloadDir = filepath.Clean(*patch.DownloadDir)
		if err := os.MkdirAll(config.DownloadDir, 0755); err != nil {
			return config, protocol.Fail("bad_request", "cannot create downloadDir: "+err.Error())
		}
	}
	return config, statefile.Write(s.Dir.Config(), config)
}
