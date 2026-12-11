package main

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/i18n"
	"modviddl/host/internal/install"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/taskdialog"
)

const (
	mbOK          = 0
	mbYesNoCancel = 3
	mbYesNo       = 4
	mbDefaultNo   = 0x100
	idYes         = 6
	idNo          = 7
)

var messageBox = windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW")

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	env := install.Env{RegRoot: registry.CURRENT_USER, RegBase: "Software"}
	if localAppData := os.Getenv("LOCALAPPDATA"); filepath.IsAbs(localAppData) {
		env.ProgramDir = filepath.Join(localAppData, "Programs", "ModVidDL")
		env.DataDir = filepath.Join(localAppData, "ModVidDL")
	}
	hostMode := len(args) > 0 && strings.HasPrefix(args[0], "chrome-extension://")
	jobMode := len(args) == 2 && args[0] == "--job" && args[1] != ""
	if hostMode || jobMode {
		if hostMode && args[0] != "chrome-extension://"+buildinfo.ExtensionID+"/" {
			return 2
		}
		dir, err := paths.Resolve()
		if err != nil {
			log.Print(err)
			return 1
		}
		logger := log.New(logFile(dir.Logs()), "", log.LstdFlags)
		store, err := newJobStore(dir, logger)
		if err != nil {
			logger.Print(err)
			return 1
		}
		if jobMode {
			if err := store.Run(args[1]); err != nil {
				logger.Printf("run job %s: %v", args[1], err)
				return 1
			}
			return 0
		}
		if err := install.RemoveRetired(store.Executable); err != nil {
			logger.Printf("remove old executable: %v", err)
		}
		return serve(os.Stdin, os.Stdout, store)
	}

	var dir string
	if env.DataDir != "" {
		dir = filepath.Join(env.DataDir, "logs")
	}
	logger := log.New(logFile(dir), "", log.LstdFlags)

	catalog := i18n.Default()
	switch {
	case len(args) == 0 && taskdialog.Available():
		return runWizard(env, catalog, logger, false)
	case len(args) == 1 && args[0] == "--uninstall" && taskdialog.Available():
		return runWizard(env, catalog, logger, true)
	// Builds without the manifest resource (plain go build) lack task
	// dialogs and fall back to message boxes.
	case len(args) == 0:
		return installHost(env, catalog, logger)
	case len(args) == 1 && args[0] == "--uninstall":
		return uninstallHost(env, catalog, logger)
	default:
		dialog(catalog, "usage", nil, mbOK)
		return 2
	}
}

func installHost(env install.Env, catalog i18n.Catalog, logger *log.Logger) int {
	if env.ProgramDir == "" {
		return reportFailure(catalog, logger, "install_failed", errors.New("LOCALAPPDATA is unavailable"))
	}
	source, err := os.Executable()
	if err != nil {
		return reportFailure(catalog, logger, "install_failed", err)
	}
	sourceInfo, err := os.Stat(source)
	if err != nil {
		return reportFailure(catalog, logger, "install_failed", err)
	}
	targetInfo, err := os.Stat(env.ExecutablePath())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return reportFailure(catalog, logger, "install_failed", err)
	}

	success := "installed"
	if targetInfo != nil {
		version, err := install.InstalledVersion(env)
		if err != nil {
			return reportFailure(catalog, logger, "install_failed", err)
		}
		if !os.SameFile(sourceInfo, targetInfo) && install.IsNewer(buildinfo.Version, version) {
			success = "updated"
		} else {
			switch dialog(catalog, "status", map[string]string{"version": version}, mbYesNoCancel) {
			case idYes:
			case idNo:
				return uninstallHost(env, catalog, logger)
			default:
				return 0
			}
		}
	}

	if err := install.Install(env, source); err != nil {
		return reportFailure(catalog, logger, "install_failed", err)
	}
	dialog(catalog, success, map[string]string{"version": buildinfo.Version}, mbOK)
	return 0
}

func uninstallHost(env install.Env, catalog i18n.Catalog, logger *log.Logger) int {
	if dialog(catalog, "confirm_uninstall", nil, mbYesNo|mbDefaultNo) != idYes {
		return 0
	}
	if env.ProgramDir == "" || env.DataDir == "" {
		return reportFailure(catalog, logger, "uninstall_failed", errors.New("LOCALAPPDATA is unavailable"))
	}
	if err := install.Uninstall(env); err != nil {
		return reportFailure(catalog, logger, "uninstall_failed", err)
	}
	if err := install.ScheduleProgramRemoval(env); err != nil {
		return reportFailure(catalog, logger, "uninstall_failed", err)
	}
	return 0
}

func dialog(catalog i18n.Catalog, key string, values map[string]string, flags uintptr) uintptr {
	return messageText(catalog, catalog.Text(key, values), flags)
}

func messageText(catalog i18n.Catalog, text string, flags uintptr) uintptr {
	title, _ := windows.UTF16PtrFromString(catalog.Text("title", nil))
	body, _ := windows.UTF16PtrFromString(text)
	result, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), flags)
	return result
}

func reportFailure(catalog i18n.Catalog, logger *log.Logger, key string, err error) int {
	logger.Print(err)
	messageText(catalog, catalog.Text(key, nil)+"\n\n"+catalog.Text("failed_body", nil), mbOK)
	return 1
}

type logFile string

func (logDir logFile) Write(data []byte) (int, error) {
	if logDir == "" {
		return len(data), nil
	}
	dir := string(logDir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return len(data), nil
	}
	file, err := os.OpenFile(filepath.Join(dir, "host.log"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0644)
	if err == nil {
		_, _ = file.Write(data)
		_ = file.Close()
	}
	return len(data), nil
}
