package ytdlp

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"modviddl/host/internal/backendapi"
	"modviddl/host/internal/nm"
	"modviddl/host/internal/procutil"
	"modviddl/host/internal/protocol"
)

type Backend struct{}

func (Backend) ID() string           { return "yt-dlp" }
func (Backend) Components() []string { return []string{"yt-dlp", "ffmpeg", "deno"} }

func baseArgs(env backendapi.Env) []string {
	// no-certifi: use the Windows certificate store, so HTTPS-inspecting
	// antivirus and corporate proxies work like they do in the browser.
	return []string{"--ignore-config", "--no-playlist", "--encoding", "utf-8",
		"--compat-options", "no-certifi",
		"--ffmpeg-location", env.ComponentDir("ffmpeg"),
		"--js-runtimes", "deno:" + filepath.Join(env.ComponentDir("deno"), "deno.exe")}
}

func probeArgs(env backendapi.Env, params protocol.ProbeParams) []string {
	args := append(baseArgs(env), "-J")
	return append(append(args, playlistArgs(params.PlaylistItem)...), "--", params.URL)
}

// playlistArgs overrides --no-playlist: the page is a playlist and the caller wants one of its entries.
func playlistArgs(item *int) []string {
	if item == nil {
		return nil
	}
	return []string{"--yes-playlist", "--playlist-items", strconv.Itoa(*item)}
}

func downloadArgs(env backendapi.Env, job protocol.Job) []string {
	outputTemplate := "%(title).150B [%(id)s].%(ext)s"
	if job.Options.FileName != nil {
		if name := sanitizeFileName(*job.Options.FileName); name != "" {
			outputTemplate = strings.ReplaceAll(name, "%", "%%") + ".%(ext)s"
		}
	}
	args := append(baseArgs(env), "-f", job.Format, "--newline", "--no-quiet", "--no-simulate", "--no-mtime", "--windows-filenames",
		"-P", env.DownloadDir, "-o", outputTemplate,
		"--progress-template", "download:MVDL_P %(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
		"--print", "before_dl:MVDL_T %(title)s", "--print", "after_move:MVDL_F %(filepath)s")
	if job.Options.AudioOnly != "" {
		args = append(args, "-x", "--audio-format", job.Options.AudioOnly)
	}
	if len(job.Options.Subtitles) != 0 {
		// --embed-subs fetches the subtitles itself and deletes the files after
		// embedding; adding --write-subs would keep them next to the video.
		if job.Options.EmbedSubtitles {
			args = append(args, "--embed-subs")
		} else {
			args = append(args, "--write-subs")
		}
		args = append(args, "--write-auto-subs", "--sub-langs", strings.Join(job.Options.Subtitles, ","))
	}
	args = append(args, playlistArgs(job.Options.PlaylistItem)...)
	return append(args, "--", job.URL)
}

func sanitizeFileName(name string) string {
	name = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsControl(r):
			return -1
		case strings.ContainsRune(`<>:"/\|?*`, r):
			return '_'
		default:
			return r
		}
	}, name)
	name = strings.TrimRight(strings.Join(strings.Fields(name), " "), " .")
	stem, _, _ := strings.Cut(name, ".")
	stem = strings.ToUpper(strings.TrimRight(stem, " "))
	switch stem {
	case "CON", "PRN", "AUX", "NUL",
		"COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
		"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
		name = "_" + name
	}
	if len(name) > 150 {
		end := 150
		for !utf8.RuneStart(name[end]) {
			end--
		}
		name = name[:end]
	}
	return strings.TrimRight(name, " .")
}

func executable(env backendapi.Env) string {
	return filepath.Join(env.ComponentDir("yt-dlp"), "yt-dlp.exe")
}

// toolEnvironment sets UTF-8 output and, when available, points Python's ssl
// and curl_cffi (used for some YouTube requests) at the Windows root bundle.
func toolEnvironment(benv backendapi.Env) []string {
	override := map[string]string{"PYTHONUTF8": "1"}
	if benv.CABundle != "" {
		override["SSL_CERT_FILE"] = benv.CABundle
		override["CURL_CA_BUNDLE"] = benv.CABundle
	}
	env := slices.DeleteFunc(os.Environ(), func(entry string) bool {
		key, _, _ := strings.Cut(entry, "=")
		for name := range override {
			if strings.EqualFold(key, name) {
				return true
			}
		}
		return false
	})
	for name, value := range override {
		env = append(env, name+"="+value)
	}
	return env
}

func (Backend) Probe(ctx context.Context, env backendapi.Env, params protocol.ProbeParams) (protocol.ProbeResult, error) {
	var stdout bytes.Buffer
	var stderr toolErrors
	if err := procutil.Run(ctx, executable(env), probeArgs(env, params), toolEnvironment(env), &stdout, &stderr); err != nil {
		return protocol.ProbeResult{}, stderr.failure(err)
	}
	result, err := parseProbe(stdout.Bytes())
	if err != nil {
		return result, fmt.Errorf("parse yt-dlp probe: %w", err)
	}
	result.Trim(nm.WriteLimit)
	return result, nil
}

func (Backend) Download(ctx context.Context, env backendapi.Env, job protocol.Job, report func(backendapi.Update)) (string, error) {
	var output string
	stdout := lineWriter{line: func(line string) {
		update, file := parseLine(line, job.Options.FileName)
		if file != "" {
			output = file
		}
		if update.Title != "" || update.Progress != nil {
			report(update)
		}
	}}
	var stderr toolErrors
	err := procutil.Run(ctx, executable(env), downloadArgs(env, job), toolEnvironment(env), &stdout, &stderr)
	stdout.flush()
	if err != nil {
		return "", stderr.failure(err)
	}
	if output == "" {
		return "", errors.New("yt-dlp did not report an output file")
	}
	return output, nil
}

type toolErrors struct {
	writer lineWriter
	last   string
}

func (e *toolErrors) Write(data []byte) (int, error) {
	if e.writer.line == nil {
		e.writer.line = func(line string) {
			if strings.HasPrefix(line, "ERROR:") {
				e.last = line
			}
		}
	}
	return e.writer.Write(data)
}

func (e *toolErrors) failure(err error) error {
	e.writer.flush()
	if e.last != "" {
		return errors.New(e.last)
	}
	return err
}

// lineWriter handles lines split across pipe reads and bounds memory for an unterminated line.
type lineWriter struct {
	line      func(string)
	pending   []byte
	truncated bool
}

func (w *lineWriter) Write(data []byte) (int, error) {
	length := len(data)
	for len(data) != 0 {
		before, after, complete := bytes.Cut(data, []byte{'\n'})
		const limit = 64 << 10
		remaining := limit - len(w.pending)
		if len(before) > remaining {
			w.truncated = true
			before = before[:remaining]
		}
		w.pending = append(w.pending, before...)
		if complete {
			w.flush()
		}
		data = after
	}
	return length, nil
}

func (w *lineWriter) flush() {
	if len(w.pending) != 0 && !w.truncated {
		w.line(strings.TrimSuffix(string(w.pending), "\r"))
	}
	w.pending = w.pending[:0]
	w.truncated = false
}
