package procutil

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Run assigns the suspended process to a kill-on-close job before any tool code runs.
func Run(ctx context.Context, exe string, args, env []string, stdout, stderr io.Writer) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(job)
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}

	nul, err := os.Open(os.DevNull)
	if err != nil {
		return err
	}
	defer nul.Close()
	outRead, outWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer outRead.Close()
	defer outWrite.Close()
	errRead, errWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer errRead.Close()
	defer errWrite.Close()

	var process windows.ProcessInformation
	if err := createSuspended(exe, args, env, [3]*os.File{nul, outWrite, errWrite}, &process); err != nil {
		return err
	}
	defer windows.CloseHandle(process.Process)
	defer windows.CloseHandle(process.Thread)
	_ = outWrite.Close()
	_ = errWrite.Close()
	if err := windows.AssignProcessToJobObject(job, process.Process); err != nil {
		_ = windows.TerminateProcess(process.Process, 1)
		return fmt.Errorf("assign tool process to job: %w", err)
	}

	copyResults := make(chan error, 2)
	for _, pipe := range []struct {
		source *os.File
		dest   io.Writer
	}{{outRead, stdout}, {errRead, stderr}} {
		go func() {
			_, err := io.Copy(pipe.dest, pipe.source)
			_ = pipe.source.Close()
			copyResults <- err
		}()
	}

	var exitCode uint32
	runErr := func() error {
		if _, err := windows.ResumeThread(process.Thread); err != nil {
			return err
		}
		finished := make(chan error, 1)
		go func() {
			_, err := windows.WaitForSingleObject(process.Process, windows.INFINITE)
			finished <- err
		}()
		select {
		case err := <-finished:
			if err != nil {
				return err
			}
		case <-ctx.Done():
			_ = windows.TerminateJobObject(job, 1)
			<-finished
			return ctx.Err()
		}
		if err := windows.GetExitCodeProcess(process.Process, &exitCode); err != nil {
			return err
		}
		if exitCode != 0 {
			return fmt.Errorf("tool exited with code %d", exitCode)
		}
		return nil
	}()
	// Close out any descendants that still hold the output pipes.
	_ = windows.TerminateJobObject(job, 1)
	return errors.Join(runErr, <-copyResults, <-copyResults)
}

func createSuspended(exe string, args, env []string, files [3]*os.File, process *windows.ProcessInformation) error {
	app, err := windows.UTF16PtrFromString(exe)
	if err != nil {
		return err
	}
	command, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(append([]string{exe}, args...)))
	if err != nil {
		return err
	}
	var environment *uint16
	if env != nil {
		sorted := slices.Clone(env)
		slices.SortFunc(sorted, func(a, b string) int {
			return strings.Compare(strings.ToUpper(a), strings.ToUpper(b))
		})
		block := []uint16{}
		for _, entry := range sorted {
			item, err := windows.UTF16FromString(entry)
			if err != nil {
				return err
			}
			block = append(block, item...)
		}
		if len(block) == 0 {
			block = append(block, 0)
		}
		block = append(block, 0)
		environment = &block[0]
	}

	var inherited [3]windows.Handle
	current := windows.CurrentProcess()
	for i, file := range files {
		if err := windows.DuplicateHandle(current, windows.Handle(file.Fd()), current, &inherited[i], 0, true, windows.DUPLICATE_SAME_ACCESS); err != nil {
			return err
		}
		defer windows.CloseHandle(inherited[i])
	}

	attributes, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return err
	}
	defer attributes.Delete()
	if err := attributes.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&inherited[0]), unsafe.Sizeof(inherited)); err != nil {
		return err
	}
	startup := windows.StartupInfoEx{
		StartupInfo: windows.StartupInfo{
			Flags: windows.STARTF_USESTDHANDLES, StdInput: inherited[0], StdOutput: inherited[1], StdErr: inherited[2],
		},
		ProcThreadAttributeList: attributes.List(),
	}
	startup.Cb = uint32(unsafe.Sizeof(startup))
	flags := uint32(windows.CREATE_NO_WINDOW | windows.CREATE_SUSPENDED | windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT)
	return windows.CreateProcess(app, command, nil, nil, true, flags, environment, nil, &startup.StartupInfo, process)
}

func SpawnDetached(exe string, args []string, logf func(string, ...any)) (*os.Process, error) {
	nul, err := os.OpenFile(os.DevNull, os.O_RDWR, 0)
	if err != nil {
		return nil, err
	}
	defer nul.Close()
	flags := uint32(windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW)
	start := func(flags uint32) (*os.Process, error) {
		cmd := exec.Command(exe, args...)
		cmd.Stdin, cmd.Stdout, cmd.Stderr = nul, nul, nul
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: flags}
		if err := cmd.Start(); err != nil {
			return nil, err
		}
		return cmd.Process, nil
	}
	process, err := start(flags | windows.CREATE_BREAKAWAY_FROM_JOB)
	if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
		logf("CREATE_BREAKAWAY_FROM_JOB denied, retrying without breakaway")
		return start(flags)
	}
	return process, err
}

func Alive(pid int) (bool, error) {
	if pid <= 0 {
		return false, nil
	}
	process, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer windows.CloseHandle(process)
	result, err := windows.WaitForSingleObject(process, 0)
	return result == uint32(windows.WAIT_TIMEOUT), err
}
