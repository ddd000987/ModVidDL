// Package taskdialog wraps the Win32 TaskDialogIndirect API so that a
// sequence of pages (a small setup wizard) can be shown in one native window.
//
// TaskDialogIndirect exists only in Common Controls v6, which a process gets
// through its application manifest. A build without the manifest resource
// (plain `go build`) reports Available() == false, and callers fall back to
// message boxes.
package taskdialog

import (
	"encoding/binary"
	"errors"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Common buttons, combined in Page.Common.
const (
	CommonOK     = 0x01
	CommonCancel = 0x08
	CommonClose  = 0x20
)

// IDs that the common buttons report.
const (
	IDOK     = 1
	IDCancel = 2
	IDClose  = 8
)

// Icon selects the large icon next to the heading.
type Icon int

const (
	IconNone Icon = iota
	IconApp       // the exe's own "APP" icon resource
	IconWarning
	IconError
	IconInformation
)

type Button struct {
	ID   int
	Text string // with Page.CommandLinks, "Title\nNote"
}

type Page struct {
	Title        string
	Icon         Icon
	Heading      string
	Content      string
	Footer       string // may contain <a href="...">links</a>
	Expanded     string // collapsed details under a "See details" toggle
	Buttons      []Button
	CommandLinks bool
	Common       int
	Default      int
	Marquee      bool // show an animated progress bar
	// Width is the content width in dialog units; 0 lets Windows choose.
	// Keeping it the same on every page stops the window from resizing.
	Width int

	// OnShow runs when the page is shown.
	OnShow func(d *Dialog)
	// OnButton runs when a button is clicked. Returning true keeps the dialog
	// open (typically after Navigate); false closes it with that button's ID.
	OnButton func(d *Dialog, id int) bool
	// OnLink runs when a footer or content link is clicked.
	OnLink func(href string)
	// OnTimer runs about every 200 ms while the page is shown.
	OnTimer func(d *Dialog)
}

// Dialog is the running window. Its methods may be called only from the
// page callbacks, which run on the thread that called Run.
type Dialog struct {
	hwnd    uintptr
	page    *Page
	configs []*config
}

var (
	comctl32           = windows.NewLazySystemDLL("comctl32.dll")
	taskDialogIndirect = comctl32.NewProc("TaskDialogIndirect")
	user32             = windows.NewLazySystemDLL("user32.dll")
	sendMessage        = user32.NewProc("SendMessageW")
	callback           = syscall.NewCallback(dispatch)
	active             *Dialog
	errUnavailable     = errors.New("TaskDialogIndirect is unavailable")
	appIconName, _     = windows.UTF16PtrFromString("APP")
	is64bit            = unsafe.Sizeof(uintptr(0)) == 8
	moduleHandle, _, _ = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
)

// Available reports whether task dialogs can be shown in this process.
func Available() bool {
	return is64bit && taskDialogIndirect.Find() == nil
}

const (
	wmUser               = 0x0400
	tdmNavigatePage      = wmUser + 101
	tdmSetMarquee        = wmUser + 107
	tdmEnableButton      = wmUser + 111
	tdnCreated           = 0
	tdnNavigated         = 1
	tdnButtonClicked     = 2
	tdnHyperlinkClicked  = 3
	tdnTimer             = 4
	tdnDestroyed         = 5
	tdfEnableHyperlinks  = 0x0001
	tdfAllowCancellation = 0x0008
	tdfUseCommandLinks   = 0x0010
	tdfShowMarquee       = 0x0400
	tdfCallbackTimer     = 0x0800
	sFalse               = 1
)

// Run shows first and returns the ID of the button that closed the dialog.
// It locks the calling goroutine to its OS thread for the dialog's lifetime.
func Run(first *Page) (int, error) {
	if !Available() {
		return 0, errUnavailable
	}
	if active != nil {
		return 0, errors.New("a task dialog is already open")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	d := &Dialog{page: first}
	active = d
	defer func() { active = nil }()
	cfg := d.build(first)
	var button int32
	hr, _, _ := taskDialogIndirect.Call(uintptr(unsafe.Pointer(&cfg.buf[0])), uintptr(unsafe.Pointer(&button)), 0, 0)
	runtime.KeepAlive(d)
	if hr != 0 {
		return 0, windows.Errno(hr)
	}
	return int(button), nil
}

// Navigate replaces the current page with p in the same window.
func (d *Dialog) Navigate(p *Page) {
	d.page = p
	cfg := d.build(p)
	sendMessage.Call(d.hwnd, tdmNavigatePage, 0, uintptr(unsafe.Pointer(&cfg.buf[0])))
}

func (d *Dialog) EnableButton(id int, enabled bool) {
	sendMessage.Call(d.hwnd, tdmEnableButton, uintptr(id), boolArg(enabled))
}

func boolArg(b bool) uintptr {
	if b {
		return 1
	}
	return 0
}

func dispatch(hwnd, notification, wParam, lParam, _ uintptr) uintptr {
	d := active
	if d == nil {
		return 0
	}
	d.hwnd = hwnd
	page := d.page
	switch notification {
	case tdnCreated, tdnNavigated:
		// Keep only the config of the page now shown; the window has copied
		// what it needs from older ones.
		if len(d.configs) > 1 {
			d.configs = d.configs[len(d.configs)-1:]
		}
		if page.Marquee {
			sendMessage.Call(hwnd, tdmSetMarquee, 1, 0)
		}
		if page.OnShow != nil {
			page.OnShow(d)
		}
	case tdnButtonClicked:
		if page.OnButton != nil && page.OnButton(d, int(wParam)) {
			return sFalse
		}
	case tdnHyperlinkClicked:
		if page.OnLink != nil {
			page.OnLink(windows.UTF16PtrToString(*(**uint16)(unsafe.Pointer(&lParam))))
		}
	case tdnTimer:
		if page.OnTimer != nil {
			page.OnTimer(d)
		}
	case tdnDestroyed:
		d.hwnd = 0
	}
	return 0
}

// config holds a packed TASKDIALOGCONFIG (commctrl.h declares it with 1-byte
// packing) and keeps every buffer it points to alive.
type config struct {
	buf     [160]byte
	buttons []byte
	keep    []*uint16
}

// Field offsets of the packed 64-bit TASKDIALOGCONFIG.
const (
	offSize         = 0
	offInstance     = 12
	offFlags        = 20
	offCommon       = 24
	offTitle        = 28
	offMainIcon     = 36
	offHeading      = 44
	offContent      = 52
	offButtonCount  = 60
	offButtons      = 64
	offDefault      = 72
	offExpanded     = 100
	offFooter       = 132
	offCallback     = 140
	offWidth        = 156
	buttonEntrySize = 12 // packed TASKDIALOG_BUTTON: int32 id + pointer
)

func (d *Dialog) build(p *Page) *config {
	cfg := &config{}
	d.configs = append(d.configs, cfg)
	text := func(s string) uintptr {
		if s == "" {
			return 0
		}
		ptr, err := windows.UTF16PtrFromString(s)
		if err != nil {
			return 0
		}
		cfg.keep = append(cfg.keep, ptr)
		return uintptr(unsafe.Pointer(ptr))
	}
	le := binary.LittleEndian
	put := func(offset int, value uintptr) { le.PutUint64(cfg.buf[offset:], uint64(value)) }

	flags := uint32(tdfCallbackTimer)
	if p.OnLink != nil {
		flags |= tdfEnableHyperlinks
	}
	if p.CommandLinks {
		flags |= tdfUseCommandLinks
	}
	if p.Marquee {
		flags |= tdfShowMarquee
	}
	if p.Common&(CommonCancel) != 0 {
		flags |= tdfAllowCancellation
	}

	le.PutUint32(cfg.buf[offSize:], uint32(len(cfg.buf)))
	put(offInstance, moduleHandle)
	le.PutUint32(cfg.buf[offFlags:], flags)
	le.PutUint32(cfg.buf[offCommon:], uint32(p.Common))
	put(offTitle, text(p.Title))
	switch p.Icon {
	case IconApp:
		put(offMainIcon, uintptr(unsafe.Pointer(appIconName)))
	case IconWarning:
		put(offMainIcon, 0xFFFF) // TD_WARNING_ICON, MAKEINTRESOURCE(-1)
	case IconError:
		put(offMainIcon, 0xFFFE) // TD_ERROR_ICON
	case IconInformation:
		put(offMainIcon, 0xFFFD) // TD_INFORMATION_ICON
	}
	put(offHeading, text(p.Heading))
	put(offContent, text(p.Content))
	if len(p.Buttons) > 0 {
		cfg.buttons = make([]byte, len(p.Buttons)*buttonEntrySize)
		for i, b := range p.Buttons {
			entry := cfg.buttons[i*buttonEntrySize:]
			le.PutUint32(entry, uint32(int32(b.ID)))
			le.PutUint64(entry[4:], uint64(text(b.Text)))
		}
		le.PutUint32(cfg.buf[offButtonCount:], uint32(len(p.Buttons)))
		put(offButtons, uintptr(unsafe.Pointer(&cfg.buttons[0])))
	}
	le.PutUint32(cfg.buf[offDefault:], uint32(int32(p.Default)))
	put(offExpanded, text(p.Expanded))
	put(offFooter, text(p.Footer))
	put(offCallback, callback)
	le.PutUint32(cfg.buf[offWidth:], uint32(p.Width))
	return cfg
}
