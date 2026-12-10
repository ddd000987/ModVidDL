package components

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
)

type releaseFixture struct {
	binary, sums       []byte
	redirect, tampered bool
	downloaded         atomic.Int32
}

func testManager(t *testing.T) (Manager, map[string]*releaseFixture) {
	t.Helper()
	releases := map[string]*releaseFixture{}
	for _, d := range descriptors {
		releases[d.id] = &releaseFixture{}
	}
	releases["yt-dlp"].set(descriptors[0], []byte("yt-dlp executable"))
	releases["ffmpeg"].set(descriptors[1], testZip(t, map[string]string{
		"release/bin/ffmpeg.exe": "ffmpeg", "release/bin/ffprobe.exe": "ffprobe",
		"release/bin/avcodec.dll": "codec", "release/bin/nested/readme.txt": "inside bin", "note.txt": "outside bin",
	}))
	releases["deno"].set(descriptors[2], testZip(t, map[string]string{"deno.exe": "deno", "README.md": "not installed"}))
	mux := http.NewServeMux()
	server := httptest.NewTLSServer(mux)
	t.Cleanup(server.Close)
	for _, d := range descriptors {
		fixture := releases[d.id]
		mux.HandleFunc("/repos/"+d.repo+"/releases/"+d.release, func(w http.ResponseWriter, r *http.Request) {
			if r.UserAgent() != "ModVidDL-Host/"+buildinfo.Version {
				t.Errorf("unexpected User-Agent %q", r.UserAgent())
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v1.2.3",
				"assets": []asset{
					{Name: d.asset, URL: server.URL + "/binary/" + d.id, Size: int64(len(fixture.binary)), UpdatedAt: time.Date(2026, 12, 10, 2, 0, 0, 0, time.UTC)},
					{Name: d.sums, URL: server.URL + "/sums/" + d.id},
				},
			})
		})
		mux.HandleFunc("/sums/"+d.id, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(fixture.sums) })
		mux.HandleFunc("/binary/"+d.id, func(w http.ResponseWriter, r *http.Request) {
			fixture.downloaded.Add(1)
			switch {
			case fixture.redirect:
				http.Redirect(w, r, "https://github.com.invalid/not-allowed", http.StatusFound)
			case fixture.tampered:
				_, _ = w.Write([]byte("tampered"))
			default:
				_, _ = w.Write(fixture.binary)
			}
		})
	}
	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	transport := server.Client().Transport.(*http.Transport).Clone()
	// Local antivirus can re-sign the httptest certificate on Windows.
	// Limit this test-only transport to the server's exact loopback address.
	transport.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	dial := transport.DialContext
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != parsed.Host {
			return nil, fmt.Errorf("unexpected test destination: %s", address)
		}
		return dial(ctx, network, address)
	}
	t.Cleanup(transport.CloseIdleConnections)
	return Manager{Dir: paths.DataDir(t.TempDir()), APIBase: server.URL, AllowedDownloadHosts: []string{parsed.Hostname()}, Client: &http.Client{Transport: transport}}, releases
}

func (f *releaseFixture) set(d descriptor, binary []byte) {
	f.binary = binary
	hash := fmt.Sprintf("%X", sha256.Sum256(binary))
	if d.id == "deno" {
		f.sums = []byte("Algorithm : SHA256\r\nHash      : " + hash + "\r\nPath      : C:\\downloads\\" + d.asset + "\r\n")
	} else {
		f.sums = []byte(strings.Repeat("0", 64) + "  unrelated.exe\n" + hash + " *" + d.asset + "\n")
	}
}

func testZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var data bytes.Buffer
	archive := zip.NewWriter(&data)
	for name, contents := range files {
		entry, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(contents)); err != nil {
			t.Fatal(err)
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestEnsureUpdateAndPrune(t *testing.T) {
	manager, releases := testManager(t)
	status, err := manager.Status()
	if err != nil || len(status.Components) != 3 {
		t.Fatalf("initial status: %+v, %v", status, err)
	}
	for _, c := range status.Components {
		if c.Installed {
			t.Fatalf("unexpected installed component: %+v", c)
		}
	}
	ids := []string{"yt-dlp", "ffmpeg", "deno"}
	phases := make(map[string][]string)
	last := make(map[string]time.Time)
	status, err = manager.Ensure(t.Context(), ids, func(event protocol.ComponentProgress) {
		now := time.Now()
		if !last[event.ID].IsZero() && now.Sub(last[event.ID]) < 240*time.Millisecond {
			t.Error("component progress emitted too frequently")
		}
		last[event.ID] = now
		phases[event.ID] = append(phases[event.ID], event.Phase)
	})
	if err != nil {
		t.Fatal(err)
	}
	for i, c := range status.Components {
		expected := "v1.2.3"
		if c.ID == "ffmpeg" {
			expected = "2026-12-10"
		}
		if !c.Installed || c.ID != ids[i] || c.Version != expected || c.SizeBytes == nil || *c.SizeBytes <= 0 {
			t.Fatalf("installed status: %+v", c)
		}
		if !reflect.DeepEqual(phases[c.ID], []string{"download", "verify", "extract", "done"}) {
			t.Errorf("phases for %s: %v", c.ID, phases[c.ID])
		}
	}
	for id, want := range map[string][]string{
		"yt-dlp": {"yt-dlp.exe"},
		"ffmpeg": {"avcodec.dll", "ffmpeg.exe", "ffprobe.exe", "readme.txt"},
		"deno":   {"deno.exe"},
	} {
		entries, err := os.ReadDir(manager.ComponentDir(id))
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, entry := range entries {
			names = append(names, entry.Name())
		}
		if !reflect.DeepEqual(names, want) {
			t.Errorf("files for %s: %v", id, names)
		}
	}
	if err := manager.Check(t.Context(), ids); err != nil {
		t.Fatal(err)
	}

	update, err := manager.Update(t.Context(), nil, nil)
	if err != nil || len(update.Updated) != 0 {
		t.Fatalf("unchanged update: %+v, %v", update, err)
	}
	for _, fixture := range releases {
		if fixture.downloaded.Load() != 1 {
			t.Error("unchanged asset was downloaded again")
		}
	}
	releases["yt-dlp"].set(descriptors[0], []byte("new binary, same release tag"))
	update, err = manager.Update(t.Context(), []string{"yt-dlp"}, nil)
	if err != nil || len(update.Updated) != 1 || update.Updated[0].ID != "yt-dlp" || releases["yt-dlp"].downloaded.Load() != 2 {
		t.Fatalf("changed update: %+v, %v", update, err)
	}
	data, err := os.ReadFile(filepath.Join(manager.ComponentDir("yt-dlp"), "yt-dlp.exe"))
	if err != nil || string(data) != "new binary, same release tag" {
		t.Fatalf("updated binary: %q, %v", data, err)
	}

	_, err = manager.Prune(t.Context(), nil, func(context.Context) (func(), error) { return nil, protocol.Fail("busy", "running") })
	assertCode(t, err, "busy")
	pruned, err := manager.Prune(t.Context(), []string{"deno"}, func(context.Context) (func(), error) { return func() {}, nil })
	if err != nil || !reflect.DeepEqual(pruned.Removed, []string{"yt-dlp", "ffmpeg"}) {
		t.Fatalf("prune: %+v, %v", pruned, err)
	}
	entries, err := os.ReadDir(manager.Dir.Bin())
	if err != nil || len(entries) != 1 || entries[0].Name() != "deno" {
		t.Fatalf("pruned bin: %v, %v", entries, err)
	}
}

func TestRejectedDownloads(t *testing.T) {
	for _, code := range []string{"checksum_mismatch", "network"} {
		t.Run(code, func(t *testing.T) {
			manager, releases := testManager(t)
			releases["yt-dlp"].tampered = code == "checksum_mismatch"
			releases["yt-dlp"].redirect = code == "network"
			_, err := manager.Ensure(t.Context(), []string{"yt-dlp"}, nil)
			assertCode(t, err, code)
			if code == "network" && !strings.Contains(err.Error(), "disallowed redirect") {
				t.Fatal(err)
			}
			entries, err := os.ReadDir(manager.Dir.Bin())
			if err != nil || len(entries) != 0 {
				t.Fatalf("failed install left files: %v, %v", entries, err)
			}
			if _, err := os.Stat(manager.Dir.Components()); !os.IsNotExist(err) {
				t.Fatalf("metadata created: %v", err)
			}
		})
	}
}

func TestChecksum(t *testing.T) {
	a, b := strings.Repeat("A", 64), strings.Repeat("b", 64)
	for _, tc := range []struct{ input, want string }{
		{a + "  another.exe\n" + b + " *asset.exe", b},
		{"Hash : " + a, strings.ToLower(a)},
		{a + "  another.exe\nmissing asset.exe", ""},
		{a + "\n" + b, ""},
		{a + "0", ""},
	} {
		got, err := checksum(tc.input, "asset.exe")
		if got != tc.want || (err != nil) != (tc.want == "") {
			t.Errorf("checksum %q: %q, %v", tc.input, got, err)
		}
	}
}

func assertCode(t *testing.T, err error, code string) {
	t.Helper()
	var failure *protocol.ErrorInfo
	if !errors.As(err, &failure) || failure.Code != code {
		t.Fatalf("error = %v, want %s", err, code)
	}
}
