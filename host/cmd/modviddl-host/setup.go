package main

import (
	"errors"
	"fmt"
	"html"
	"io/fs"
	"log"
	"os"
	"time"

	"golang.org/x/sys/windows"
	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/i18n"
	"modviddl/host/internal/install"
	td "modviddl/host/internal/taskdialog"
)

// Custom button IDs; the common buttons use IDs below 100.
const (
	buttonInstall = 100 + iota
	buttonUninstall
	buttonFinish
)

// minimumProgress keeps the progress page on screen long enough to be read;
// installing usually takes a fraction of a second.
const minimumProgress = 800 * time.Millisecond

type startPage int

const (
	startInstall startPage = iota
	startUpgrade
	startStatus
)

// chooseStart picks the first page for a double-click. installed is the
// registered version ("" when unknown); sameFile is true when the running exe
// is the installed one.
func chooseStart(exists bool, installed string, sameFile bool) startPage {
	switch {
	case !exists || installed == "":
		return startInstall
	case !sameFile && install.IsNewer(buildinfo.Version, installed):
		return startUpgrade
	default:
		return startStatus
	}
}

// wizard is the setup window shown on double-click and by --uninstall.
type wizard struct {
	env     install.Env
	catalog i18n.Catalog
	logger  *log.Logger
	source  string
	// removeProgram is set after a successful uninstall; the program folder
	// is removed once the window closes, as the running exe may live in it.
	removeProgram bool
	failed        bool
}

func runWizard(env install.Env, catalog i18n.Catalog, logger *log.Logger, uninstall bool) int {
	w := &wizard{env: env, catalog: catalog, logger: logger}
	first, err := w.firstPage(uninstall)
	if err != nil {
		logger.Print(err)
		first = w.failurePage(failureKey(uninstall), err)
	}
	result, err := td.Run(first)
	if err != nil {
		logger.Print(err)
		return 1
	}
	if w.removeProgram {
		if err := install.ScheduleProgramRemoval(env); err != nil {
			logger.Print(err)
			return 1
		}
	}
	if w.failed || (result != buttonFinish && result != td.IDCancel && result != td.IDClose) {
		return 1
	}
	return 0
}

func failureKey(uninstall bool) string {
	if uninstall {
		return "uninstall_failed"
	}
	return "install_failed"
}

func (w *wizard) text(key string, values map[string]string) string {
	return w.catalog.Text(key, values)
}

func (w *wizard) versionValues(installed string) map[string]string {
	return map[string]string{"version": buildinfo.Version, "installed": installed, "dir": w.env.ProgramDir}
}

func (w *wizard) firstPage(uninstall bool) (*td.Page, error) {
	if w.env.ProgramDir == "" || w.env.DataDir == "" {
		return nil, errors.New("LOCALAPPDATA is unavailable")
	}
	if uninstall {
		return w.confirmUninstallPage(), nil
	}
	source, err := os.Executable()
	if err != nil {
		return nil, err
	}
	w.source = source
	sourceInfo, err := os.Stat(source)
	if err != nil {
		return nil, err
	}
	targetInfo, err := os.Stat(w.env.ExecutablePath())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	installed := ""
	if targetInfo != nil {
		// A missing or unreadable uninstall entry is repaired by installing.
		installed, _ = install.InstalledVersion(w.env)
	}
	sameFile := targetInfo != nil && os.SameFile(sourceInfo, targetInfo)
	values := w.versionValues(installed)
	switch chooseStart(targetInfo != nil, installed, sameFile) {
	case startInstall:
		return w.page(td.Page{
			Icon:    td.IconApp,
			Heading: w.text("welcome_heading", values),
			Content: w.text("welcome_body", values),
			Footer:  w.text("version_footer", values),
			Buttons: []td.Button{{ID: buttonInstall, Text: w.text("install_button", nil)}},
			Common:  td.CommonCancel,
			Default: buttonInstall,
			OnButton: w.onStart(func() *td.Page {
				return w.installPage("installing_heading", "installed_heading", values)
			}),
		}), nil
	case startUpgrade:
		return w.page(td.Page{
			Icon:    td.IconApp,
			Heading: w.text("upgrade_heading", values),
			Content: w.text("upgrade_body", values),
			Buttons: []td.Button{{ID: buttonInstall, Text: w.text("update_button", nil)}},
			Common:  td.CommonCancel,
			Default: buttonInstall,
			OnButton: w.onStart(func() *td.Page {
				return w.installPage("updating_heading", "updated_heading", values)
			}),
		}), nil
	default:
		return w.page(td.Page{
			Icon:    td.IconApp,
			Heading: w.text("status_heading", values),
			Content: w.text("status_body", values),
			Buttons: []td.Button{
				{ID: buttonInstall, Text: w.text("reinstall_link", nil)},
				{ID: buttonUninstall, Text: w.text("uninstall_link", nil)},
			},
			CommandLinks: true,
			Common:       td.CommonCancel,
			Default:      td.IDCancel,
			OnButton: func(d *td.Dialog, id int) bool {
				switch id {
				case buttonInstall:
					d.Navigate(w.installPage("installing_heading", "installed_heading", values))
				case buttonUninstall:
					d.Navigate(w.confirmUninstallPage())
				default:
					return false
				}
				return true
			},
		}), nil
	}
}

// page fills in what every page shares.
func (w *wizard) page(p td.Page) *td.Page {
	p.Title = w.text("title", nil)
	p.Width = 260
	return &p
}

// onStart navigates to next when the page's buttonInstall or
// buttonUninstall is clicked, and closes the window for any other button.
func (w *wizard) onStart(next func() *td.Page) func(*td.Dialog, int) bool {
	return func(d *td.Dialog, id int) bool {
		if id != buttonInstall && id != buttonUninstall {
			return false
		}
		d.Navigate(next())
		return true
	}
}

func (w *wizard) installPage(heading, done string, values map[string]string) *td.Page {
	return w.progressPage(w.text(heading, values), w.text("installing_body", nil), func() error {
		return install.Install(w.env, w.source)
	}, func() *td.Page {
		return w.page(td.Page{
			Icon:    td.IconApp,
			Heading: w.text(done, values),
			Content: w.text("installed_body", nil),
			Footer:  link("folder", w.text("open_folder", nil)),
			OnLink: func(string) {
				openFolder(w.env.ProgramDir)
			},
			Buttons: []td.Button{{ID: buttonFinish, Text: w.text("finish_button", nil)}},
			Default: buttonFinish,
		})
	}, "install_failed")
}

func (w *wizard) confirmUninstallPage() *td.Page {
	return w.page(td.Page{
		Icon:    td.IconWarning,
		Heading: w.text("confirm_uninstall_heading", nil),
		Content: w.text("confirm_uninstall_body", nil),
		Buttons: []td.Button{{ID: buttonUninstall, Text: w.text("uninstall_button", nil)}},
		Common:  td.CommonCancel,
		Default: td.IDCancel,
		OnButton: w.onStart(func() *td.Page {
			return w.progressPage(w.text("uninstalling_heading", nil), "", func() error {
				return install.Uninstall(w.env)
			}, func() *td.Page {
				w.removeProgram = true
				return w.page(td.Page{
					Icon:    td.IconApp,
					Heading: w.text("uninstalled_heading", nil),
					Content: w.text("uninstalled_body", nil),
					Buttons: []td.Button{{ID: buttonFinish, Text: w.text("finish_button", nil)}},
					Default: buttonFinish,
				})
			}, "uninstall_failed")
		}),
	})
}

// progressPage runs task in the background behind an animated progress bar,
// then shows the page that done returns, or a failure page.
func (w *wizard) progressPage(heading, content string, task func() error, done func() *td.Page, failure string) *td.Page {
	var (
		started time.Time
		result  chan error
	)
	return w.page(td.Page{
		Heading: heading,
		Content: content,
		Marquee: true,
		Common:  td.CommonCancel,
		OnShow: func(d *td.Dialog) {
			d.EnableButton(td.IDCancel, false)
			if result != nil {
				return
			}
			started = time.Now()
			result = make(chan error, 1)
			go func() { result <- task() }()
		},
		OnButton: func(*td.Dialog, int) bool { return true },
		OnTimer: func(d *td.Dialog) {
			if result == nil || time.Since(started) < minimumProgress {
				return
			}
			select {
			case err := <-result:
				if err != nil {
					w.logger.Print(err)
					d.Navigate(w.failurePage(failure, err))
					return
				}
				d.Navigate(done())
			default:
			}
		},
	})
}

func (w *wizard) failurePage(key string, err error) *td.Page {
	w.failed = true
	logs := ""
	if w.env.DataDir != "" {
		logs = w.env.DataDir + `\logs`
	}
	p := td.Page{
		Icon:     td.IconError,
		Heading:  w.text(key, nil),
		Content:  w.text("failed_body", nil),
		Expanded: err.Error(),
		Common:   td.CommonClose,
	}
	if logs != "" {
		p.Footer = link("logs", w.text("open_logs", nil))
		p.OnLink = func(string) { openFolder(logs) }
	}
	return w.page(p)
}

func link(href, label string) string {
	return fmt.Sprintf(`<a href="%s">%s</a>`, href, html.EscapeString(label))
}

func openFolder(dir string) {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return
	}
	verb, _ := windows.UTF16PtrFromString("open")
	path, _ := windows.UTF16PtrFromString(dir)
	_ = windows.ShellExecute(0, verb, path, nil, nil, windows.SW_SHOWNORMAL)
}
