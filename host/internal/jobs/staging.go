package jobs

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

const stagingDirName = ".modviddl-tmp"

type staging struct {
	dir     string
	files   []string
	primary string
}

func newStaging(downloadDir, id string) (*staging, error) {
	if !filepath.IsAbs(downloadDir) || !jobID.MatchString(id) {
		return nil, errors.New("invalid download directory or job ID")
	}
	root := filepath.Join(downloadDir, stagingDirName)
	if err := os.MkdirAll(root, 0755); err != nil {
		return nil, err
	}
	name, err := stagingPath(root)
	if err != nil {
		return nil, err
	}
	attrs, err := windows.GetFileAttributes(name)
	if err != nil {
		return nil, err
	}
	if attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return nil, fmt.Errorf("staging root is a reparse point: %s", root)
	}
	if attrs&windows.FILE_ATTRIBUTE_HIDDEN == 0 {
		if err := windows.SetFileAttributes(name, attrs|windows.FILE_ATTRIBUTE_HIDDEN); err != nil {
			_ = windows.RemoveDirectory(name)
			return nil, err
		}
	}
	dir := filepath.Join(root, id)
	// A fresh directory prevents a runner from using files left by another process.
	if err := os.Mkdir(dir, 0755); err != nil {
		return nil, err
	}
	return &staging{dir: dir}, nil
}

func (s *staging) collect(output string) error {
	if !filepath.IsAbs(output) {
		return errors.New("backend output path must be absolute")
	}
	if err := s.checkDirectories(); err != nil {
		return err
	}
	// Match the reported path against the regular files we can actually publish.
	// WalkDir skips symlinks, so a reported link or path outside the workspace cannot match.
	output = filepath.Clean(output)
	err := filepath.WalkDir(s.dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.Mode().IsRegular() {
			s.files = append(s.files, path)
			if path == output || (s.primary == "" && strings.EqualFold(path, output)) {
				s.primary = path
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if s.primary == "" {
		return errors.New("backend output is not a regular file in the job work folder")
	}
	return nil
}

func (s *staging) publish() (string, error) {
	downloadDir := filepath.Dir(filepath.Dir(s.dir))
	var output string
	for _, source := range s.files {
		target, err := moveOutput(source, downloadDir)
		if err != nil {
			return "", fmt.Errorf("publish %s (remaining files in %s): %w", filepath.Base(source), s.dir, err)
		}
		if source == s.primary {
			output = target
		}
	}
	return output, nil
}

func moveOutput(source, downloadDir string) (string, error) {
	from, err := stagingPath(source)
	if err != nil {
		return "", err
	}
	name := filepath.Base(source)
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	if stem == "" {
		stem, ext = name, ""
	}
	for suffix := 0; ; suffix++ {
		candidate := name
		if suffix != 0 {
			candidate = fmt.Sprintf("%s (%d)%s", stem, suffix, ext)
		}
		target := filepath.Join(downloadDir, candidate)
		to, err := stagingPath(target)
		if err != nil {
			return "", err
		}
		// Without REPLACE_EXISTING or COPY_ALLOWED, the rename is same-volume and cannot overwrite.
		err = windows.MoveFileEx(from, to, 0)
		if err == nil {
			return target, nil
		}
		if errors.Is(err, windows.ERROR_ALREADY_EXISTS) || errors.Is(err, windows.ERROR_FILE_EXISTS) {
			continue
		}
		if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
			// Windows can report access denied when the destination is an existing directory.
			if _, statErr := os.Lstat(target); statErr == nil {
				continue
			}
		}
		return "", err
	}
}

func (s *staging) cleanup() error {
	if err := s.checkDirectories(); err != nil {
		return err
	}
	if err := os.RemoveAll(s.dir); err != nil {
		return err
	}
	root, err := stagingPath(filepath.Dir(s.dir))
	if err != nil {
		return err
	}
	// RemoveDirectory only removes an empty directory.
	err = windows.RemoveDirectory(root)
	if errors.Is(err, windows.ERROR_DIR_NOT_EMPTY) || errors.Is(err, windows.ERROR_FILE_NOT_FOUND) || errors.Is(err, windows.ERROR_PATH_NOT_FOUND) {
		return nil
	}
	return err
}

func (s *staging) checkDirectories() error {
	for _, dir := range []string{filepath.Dir(s.dir), s.dir} {
		name, err := stagingPath(dir)
		if err != nil {
			return err
		}
		attrs, err := windows.GetFileAttributes(name)
		if err != nil {
			return err
		}
		if attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 || attrs&windows.FILE_ATTRIBUTE_DIRECTORY == 0 {
			return fmt.Errorf("invalid job work directory: %s", dir)
		}
	}
	return nil
}

func stagingPath(path string) (*uint16, error) {
	// The staging directory can push an otherwise valid filename past MAX_PATH.
	if len(path) >= 248 && !strings.HasPrefix(path, `\\?\`) && !strings.HasPrefix(path, `\\.\`) {
		if strings.HasPrefix(path, `\\`) {
			path = `\\?\UNC\` + path[2:]
		} else {
			path = `\\?\` + path
		}
	}
	return windows.UTF16PtrFromString(path)
}

// discardStaging removes the work folder of a job whose runner died without
// cleaning up. The runner's tools ran in a kill-on-close job object, so
// nothing holds the files any more. Failures are only logged.
func discardStaging(downloadDir, id string, logger *log.Logger) {
	if !filepath.IsAbs(downloadDir) || !jobID.MatchString(id) {
		return
	}
	s := &staging{dir: filepath.Join(downloadDir, stagingDirName, id)}
	if _, err := os.Lstat(s.dir); err != nil {
		return
	}
	if err := s.cleanup(); err != nil && logger != nil {
		logger.Printf("remove work folder of lost job %s: %v", id, err)
	}
}
