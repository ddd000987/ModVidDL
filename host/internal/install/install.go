package install

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"modviddl/host/internal/buildinfo"
)

const exeName = "modviddl-host.exe"

type Env struct {
	ProgramDir string
	DataDir    string
	RegRoot    registry.Key
	RegBase    string
}

func (env Env) ExecutablePath() string {
	return filepath.Join(env.ProgramDir, exeName)
}

func (env Env) manifestPath() string {
	return filepath.Join(env.ProgramDir, buildinfo.HostName+".json")
}

func (env Env) registryPaths() [3]string {
	return [3]string{
		env.RegBase + `\Google\Chrome\NativeMessagingHosts\` + buildinfo.HostName,
		env.RegBase + `\Microsoft\Edge\NativeMessagingHosts\` + buildinfo.HostName,
		env.RegBase + `\Microsoft\Windows\CurrentVersion\Uninstall\ModVidDL`,
	}
}

type manifest struct {
	Name           string   `json:"name"`
	Description    string   `json:"description"`
	Path           string   `json:"path"`
	Type           string   `json:"type"`
	AllowedOrigins []string `json:"allowed_origins"`
}

func Install(env Env, srcExe string) error {
	programDir, err := filepath.Abs(env.ProgramDir)
	if err != nil {
		return err
	}
	env.ProgramDir = programDir
	if err := os.MkdirAll(programDir, 0755); err != nil {
		return err
	}
	exe := env.ExecutablePath()
	srcInfo, err := os.Stat(srcExe)
	if err != nil {
		return err
	}
	targetInfo, err := os.Stat(exe)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if targetInfo == nil || !os.SameFile(srcInfo, targetInfo) {
		if err := replaceExecutable(srcExe, exe, targetInfo != nil); err != nil {
			return err
		}
	}

	data, err := json.MarshalIndent(manifest{
		Name:           buildinfo.HostName,
		Description:    "ModVidDL Host",
		Path:           exe,
		Type:           "stdio",
		AllowedOrigins: []string{"chrome-extension://" + buildinfo.ExtensionID + "/"},
	}, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(env.manifestPath(), append(data, '\n'), 0644); err != nil {
		return err
	}

	paths := env.registryPaths()
	for _, path := range paths[:2] {
		if err := writeRegistry(env.RegRoot, path, map[string]string{"": env.manifestPath()}, nil); err != nil {
			return err
		}
	}
	return writeRegistry(env.RegRoot, paths[2], map[string]string{
		"DisplayName":     "ModVidDL Host",
		"DisplayVersion":  buildinfo.Version,
		"Publisher":       "ModVidDL",
		"InstallLocation": programDir,
		"DisplayIcon":     exe,
		"UninstallString": `"` + exe + `" --uninstall`,
	}, map[string]uint32{
		"NoModify":      1,
		"NoRepair":      1,
		"EstimatedSize": uint32((srcInfo.Size() + 1023) / 1024),
	})
}

func replaceExecutable(src, dst string, installed bool) error {
	source, err := os.Open(src)
	if err != nil {
		return err
	}
	defer source.Close()

	staged, err := os.CreateTemp(filepath.Dir(dst), "modviddl-host-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(staged.Name())
	_, copyErr := io.Copy(staged, source)
	if err := errors.Join(copyErr, staged.Close()); err != nil {
		return err
	}

	old := retiredPath(dst)
	if installed {
		if err := os.Rename(dst, old); err != nil {
			return err
		}
	}
	if err := os.Rename(staged.Name(), dst); err != nil {
		if installed {
			return errors.Join(err, os.Rename(old, dst))
		}
		return err
	}
	return nil
}

// retiredPath removes earlier retired copies of dst where it can and returns
// a free path to move the current executable to. A retired copy can still be
// mapped by a host process that Chrome started before the last upgrade; such a
// copy cannot be removed or replaced, so a unique name is used instead.
func retiredPath(dst string) string {
	_ = RemoveRetired(dst)
	old := dst + ".old"
	if _, err := os.Lstat(old); errors.Is(err, fs.ErrNotExist) {
		return old
	}
	return dst + "." + strconv.FormatInt(time.Now().UnixNano(), 36) + ".old"
}

// RemoveRetired deletes the copies of exe that earlier upgrades left behind
// (exe.old and exe.<suffix>.old). A copy that a running process still maps
// stays, and its error is returned; a later start removes it.
func RemoveRetired(exe string) error {
	stale, err := filepath.Glob(exe + ".*.old")
	if err != nil {
		return err
	}
	var errs []error
	for _, path := range append(stale, exe+".old") {
		if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func writeRegistry(root registry.Key, path string, strings map[string]string, dwords map[string]uint32) error {
	key, _, err := registry.CreateKey(root, path, registry.SET_VALUE)
	if err != nil {
		return fmt.Errorf("create registry key %s: %w", path, err)
	}
	defer key.Close()
	for name, value := range strings {
		if err := key.SetStringValue(name, value); err != nil {
			return fmt.Errorf("write registry value %s in %s: %w", name, path, err)
		}
	}
	for name, value := range dwords {
		if err := key.SetDWordValue(name, value); err != nil {
			return fmt.Errorf("write registry value %s in %s: %w", name, path, err)
		}
	}
	return nil
}

func InstalledVersion(env Env) (string, error) {
	key, err := registry.OpenKey(env.RegRoot, env.registryPaths()[2], registry.QUERY_VALUE)
	if err != nil {
		return "", err
	}
	defer key.Close()
	version, _, err := key.GetStringValue("DisplayVersion")
	return version, err
}

func IsNewer(candidate, installed string) bool {
	parse := func(version string) ([3]uint64, bool) {
		var parts [3]uint64
		core, _, _ := strings.Cut(version, "-")
		core, _, _ = strings.Cut(core, "+")
		segments := strings.Split(core, ".")
		if len(segments) != len(parts) {
			return parts, false
		}
		for i, segment := range segments {
			n, err := strconv.ParseUint(segment, 10, 64)
			if err != nil {
				return [3]uint64{}, false
			}
			parts[i] = n
		}
		return parts, true
	}
	a, valid := parse(candidate)
	if !valid || candidate == "0.0.0-dev" {
		return false
	}
	b, valid := parse(installed)
	if !valid || installed == "0.0.0-dev" {
		return true
	}
	for i := range a {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return false
}

func Uninstall(env Env) error {
	var result error
	for _, path := range env.registryPaths() {
		if err := registry.DeleteKey(env.RegRoot, path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			result = errors.Join(result, fmt.Errorf("delete registry key %s: %w", path, err))
		}
	}
	if err := os.Remove(env.manifestPath()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		result = errors.Join(result, err)
	}
	return errors.Join(result, os.RemoveAll(env.DataDir))
}

func ScheduleProgramRemoval(env Env) error {
	systemDir, err := windows.GetSystemDirectory()
	if err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(systemDir, "cmd.exe"))
	cmd.Dir = systemDir
	cmd.Env = append(os.Environ(), "MODVIDDL_REMOVE_DIR="+env.ProgramDir)
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CmdLine:       `cmd.exe /d /v:off /c ping 127.0.0.1 -n 3 >nul & rmdir /s /q "%MODVIDDL_REMOVE_DIR%"`,
		CreationFlags: windows.CREATE_NO_WINDOW | windows.DETACHED_PROCESS,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
