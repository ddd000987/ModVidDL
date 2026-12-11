package ytdlp

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"modviddl/host/internal/backendapi"
	"modviddl/host/internal/nm"
	"modviddl/host/internal/protocol"
)

func TestArgs(t *testing.T) {
	env := backendapi.Env{
		ComponentDir: func(id string) string { return filepath.Join(`D:\Program Files\ModVidDL\bin`, id) },
		DownloadDir:  `D:\My Videos`,
	}
	job := protocol.Job{URL: "https://example.com/watch?v=one&two=3", Format: "bv*[height<=1080]+ba/b",
		Options: protocol.JobOptions{AudioOnly: "m4a", Subtitles: []string{"en", "zh-TW"}, EmbedSubtitles: true}}
	base := []string{"--ignore-config", "--no-playlist", "--encoding", "utf-8",
		"--compat-options", "no-certifi",
		"--ffmpeg-location", env.ComponentDir("ffmpeg"), "--js-runtimes", "deno:" + filepath.Join(env.ComponentDir("deno"), "deno.exe")}
	probe := protocol.ProbeParams{Source: protocol.Source{Backend: "yt-dlp", URL: job.URL}}
	if got, want := probeArgs(env, probe), append(slices.Clone(base), "-J", "--", job.URL); !reflect.DeepEqual(got, want) {
		t.Fatalf("probe args: %q", got)
	}
	item := 2
	probe.PlaylistItem = &item
	if got, want := probeArgs(env, probe), append(slices.Clone(base), "-J", "--yes-playlist", "--playlist-items", "2", "--", job.URL); !reflect.DeepEqual(got, want) {
		t.Fatalf("probe playlist args: %q", got)
	}
	want := append(base, "-f", job.Format, "--newline", "--no-quiet", "--no-simulate", "--no-mtime", "--windows-filenames", "-P", env.DownloadDir, "-o", "%(title).150B [%(id)s].%(ext)s",
		"--progress-template", "download:MVDL_P %(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
		"--print", "before_dl:MVDL_T %(title)s", "--print", "after_move:MVDL_F %(filepath)s",
		"-x", "--audio-format", "m4a", "--embed-subs", "--write-auto-subs", "--sub-langs", "en,zh-TW", "--", job.URL)
	if got := downloadArgs(env, job); !reflect.DeepEqual(got, want) {
		t.Fatalf("download args: %q", got)
	}
	for _, tc := range []struct{ name, template string }{
		{"  alice: 100% %(id)s.  ", "alice_ 100%% %%(id)s.%(ext)s"},
		{" . .\x07 ", "%(title).150B [%(id)s].%(ext)s"},
	} {
		job.Options.FileName = &tc.name
		want[len(base)+10] = tc.template
		if got := downloadArgs(env, job); !reflect.DeepEqual(got, want) {
			t.Errorf("download args for %q: %q", tc.name, got)
		}
	}
	item = 3
	job.Options.PlaylistItem = &item
	got := downloadArgs(env, job)
	if tail := got[len(got)-5:]; !reflect.DeepEqual(tail, []string{"--yes-playlist", "--playlist-items", "3", "--", job.URL}) {
		t.Errorf("download args with playlistItem end with %q", tail)
	}
}

func TestSanitizeFileName(t *testing.T) {
	for _, tc := range []struct{ name, want string }{
		{`<>:"/\|?*`, "_________"},
		{"  a\t\x00\x7fb\u00a0 100% ...  ", "ab 100%"},
		{"Con", "_Con"},
		{"pRn.txt", "_pRn.txt"},
		{"Aux.", "_Aux"},
		{"nul.mp4", "_nul.mp4"},
		{"CoM1.txt", "_CoM1.txt"},
		{"lpt9", "_lpt9"},
		{"COM10", "COM10"},
		{strings.Repeat("a", 149) + "\u732b", strings.Repeat("a", 149)},
		{strings.Repeat("\u732b", 51), strings.Repeat("\u732b", 50)},
		{"NUL." + strings.Repeat("a", 146), "_NUL." + strings.Repeat("a", 145)},
		{strings.Repeat("a", 149) + ".b", strings.Repeat("a", 149)},
		{" . .\x07 ", ""},
	} {
		if got := sanitizeFileName(tc.name); got != tc.want {
			t.Errorf("sanitizeFileName(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestRecordedProbe(t *testing.T) {
	data, err := os.ReadFile("testdata/probe.json")
	if err != nil {
		t.Fatal(err)
	}
	got, err := parseProbe(data)
	if err != nil {
		t.Fatal(err)
	}
	fixture, err := os.ReadFile("../../../protocol/fixtures/probe.response.json")
	if err != nil {
		t.Fatal(err)
	}
	var want struct {
		Result protocol.ProbeResult `json:"result"`
	}
	if err := json.Unmarshal(fixture, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want.Result) {
		t.Fatalf("mapped result: %+v", got)
	}
}

func TestProbePlaylistEntry(t *testing.T) {
	got, err := parseProbe([]byte(`{"_type":"playlist","title":"post","entries":[{"title":"second","formats":[{"format_id":"hls-720","ext":"mp4","height":720,"vcodec":"avc1","acodec":"none"}]}]}`))
	if err != nil || got.Title != "second" || len(got.Formats) != 1 || *got.Formats[0].Height != 720 {
		t.Fatalf("entry: %+v, %v", got, err)
	}
	if _, err := parseProbe([]byte(`{"_type":"playlist","entries":[]}`)); err == nil {
		t.Fatal("empty playlist parsed")
	}
}

func TestProbeTrim(t *testing.T) {
	formats := make([]toolFormat, 230)
	for i := range formats {
		formats[i] = toolFormat{ID: strings.Repeat("a", 10000), Ext: "mp4", VCodec: "avc1"}
	}
	sample, err := json.Marshal(map[string]any{"title": "video", "formats": formats})
	if err != nil {
		t.Fatal(err)
	}
	result, err := parseProbe(sample)
	if err != nil || len(result.Formats) != 200 {
		t.Fatalf("formats: %d, %v", len(result.Formats), err)
	}
	result.Trim(nm.WriteLimit)
	encoded, err := json.Marshal(result)
	if err != nil || len(encoded) >= nm.WriteLimit || len(result.Formats) == 0 {
		t.Fatalf("trim result: %d bytes, %v", len(encoded), err)
	}
}

func TestRecordedDownload(t *testing.T) {
	data, err := os.ReadFile("testdata/download.stdout")
	if err != nil {
		t.Fatal(err)
	}
	var title, output string
	var phases []string
	var percents []float64
	stream := lineWriter{line: func(line string) {
		update, file := parseLine(line, nil)
		if update.Title != "" {
			title = update.Title
		}
		if file != "" {
			output = file
		}
		if update.Progress != nil {
			phases = append(phases, update.Progress.Phase)
			if update.Progress.Percent != nil {
				percents = append(percents, *update.Progress.Percent)
			}
		}
	}}
	if _, err := stream.Write(data[:33]); err != nil {
		t.Fatal(err)
	}
	if _, err := stream.Write(bytes.TrimSuffix(data[33:], []byte("\n"))); err != nil {
		t.Fatal(err)
	}
	stream.flush()
	if title != "Example video" || output != `C:\Videos\Example video [aqz-KE-bpKQ].mp4` ||
		!reflect.DeepEqual(phases, []string{"download", "download", "download", "postprocess", "postprocess"}) ||
		!reflect.DeepEqual(percents, []float64{25, 50, 100}) {
		t.Fatalf("download result: %q %q %v %v", title, output, phases, percents)
	}
}

func TestParseLine(t *testing.T) {
	for _, tc := range []struct{ line, phase string }{
		{"[FixupM3u8] Fixing MPEG-TS", "postprocess"},
		{"[ExtractAudio] Destination: file.m4a", "postprocess"},
		{"MVDL_P downloading|NA|NA|NA|NA|NA", "download"},
		{"MVDL_P downloading|0|10|NA|0|0", "download"},
		{"MVDL_P downloading|4|3|NA|Inf|NaN", "download"},
		{"MVDL_P downloading|invalid", ""},
		{"unrelated output", ""},
	} {
		update, _ := parseLine(tc.line, nil)
		if tc.phase == "" && update.Progress == nil {
			continue
		}
		if update.Progress == nil || update.Progress.Phase != tc.phase {
			t.Errorf("%q: %+v", tc.line, update)
		}
	}
	p := parseProgress("downloading|0|10|NA|0|0")
	if p.Percent == nil || *p.Percent != 0 || p.SpeedBps == nil || *p.SpeedBps != 0 || p.ETASec == nil || *p.ETASec != 0 {
		t.Errorf("zero progress: %+v", p)
	}
	p = parseProgress("downloading|4|3|NA|Inf|NaN")
	if p.Percent == nil || *p.Percent != 100 || p.SpeedBps != nil || p.ETASec != nil {
		t.Errorf("invalid numeric progress: %+v", p)
	}
}

func TestReportedTitleUsesFileName(t *testing.T) {
	name := "alice: Funny cat video [DgxuH6Xk6lS] at 100%"
	update, _ := parseLine("MVDL_T fbcdn-hash", &name)
	if update.Title != name {
		t.Errorf("reported title = %q, want %q", update.Title, name)
	}
}

func TestLastToolError(t *testing.T) {
	var stderr toolErrors
	_, _ = stderr.Write([]byte("ERROR: first\nwarning\r\nER"))
	_, _ = stderr.Write([]byte("ROR: last"))
	if err := stderr.failure(errors.New("exit")); err.Error() != "ERROR: last" {
		t.Fatal(err)
	}
}
