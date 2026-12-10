package install

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"golang.org/x/sys/windows/registry"
	"modviddl/host/internal/buildinfo"
)

func TestInstallUninstall(t *testing.T) {
	env := testEnv(t)
	source := filepath.Join(t.TempDir(), "source.exe")
	payload := make([]byte, 2049)
	putFile(t, source, payload)
	putFile(t, filepath.Join(env.DataDir, "nested", "state.json"), []byte("{}"))

	if err := Install(env, source); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(env.ProgramDir, "modviddl-host.exe")
	manifestFile := filepath.Join(env.ProgramDir, "com.modviddl.host.json")
	assertFile(t, exe, payload)
	var got manifest
	data, err := os.ReadFile(manifestFile)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	want := manifest{
		Name:           "com.modviddl.host",
		Description:    "ModVidDL Host",
		Path:           exe,
		Type:           "stdio",
		AllowedOrigins: []string{"chrome-extension://" + buildinfo.ExtensionID + "/"},
	}
	if !filepath.IsAbs(got.Path) || !reflect.DeepEqual(got, want) {
		t.Fatalf("manifest = %+v; want %+v", got, want)
	}

	chrome := env.RegBase + `\Google\Chrome\NativeMessagingHosts\com.modviddl.host`
	edge := env.RegBase + `\Microsoft\Edge\NativeMessagingHosts\com.modviddl.host`
	uninstall := env.RegBase + `\Microsoft\Windows\CurrentVersion\Uninstall\ModVidDL`
	for _, path := range []string{chrome, edge} {
		key := openTestKey(t, env.RegRoot, path)
		assertString(t, key, "", manifestFile)
		key.Close()
	}
	key := openTestKey(t, env.RegRoot, uninstall)
	for name, value := range map[string]string{
		"DisplayName":     "ModVidDL Host",
		"DisplayVersion":  buildinfo.Version,
		"Publisher":       "ModVidDL",
		"InstallLocation": env.ProgramDir,
		"DisplayIcon":     exe,
		"UninstallString": `"` + exe + `" --uninstall`,
	} {
		assertString(t, key, name, value)
	}
	for name, value := range map[string]uint64{"NoModify": 1, "NoRepair": 1, "EstimatedSize": 3} {
		got, kind, err := key.GetIntegerValue(name)
		if err != nil || kind != registry.DWORD || got != value {
			t.Errorf("registry value %s = %d, kind %d, error %v; want DWORD %d", name, got, kind, err, value)
		}
	}

	key.Close()

	for range 2 {
		if err := Uninstall(env); err != nil {
			t.Fatal(err)
		}
	}
	for _, path := range []string{chrome, edge, uninstall} {
		key, err := registry.OpenKey(env.RegRoot, path, registry.QUERY_VALUE)
		if err == nil {
			key.Close()
		}
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("uninstalled key %s: want missing key, got %v", path, err)
		}
	}
	for _, path := range []string{manifestFile, env.DataDir} {
		if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("uninstalled path %s: want missing path, got %v", path, err)
		}
	}
	assertFile(t, exe, payload)
}

func TestUpgrade(t *testing.T) {
	env := testEnv(t)
	originalVersion := buildinfo.Version
	t.Cleanup(func() { buildinfo.Version = originalVersion })

	source := filepath.Join(t.TempDir(), "source.exe")
	before, after := []byte("old executable"), []byte("new executable")
	putFile(t, source, before)
	buildinfo.Version = "0.1.0"
	if err := Install(env, source); err != nil {
		t.Fatal(err)
	}
	old, err := InstalledVersion(env)
	if err != nil || old != "0.1.0" {
		t.Fatalf("InstalledVersion = %q, %v; want 0.1.0", old, err)
	}

	putFile(t, source, after)
	buildinfo.Version = "0.2.0"
	if !IsNewer(buildinfo.Version, old) {
		t.Fatal("expected an upgrade")
	}
	if err := Install(env, source); err != nil {
		t.Fatal(err)
	}
	exe := env.ExecutablePath()
	assertFile(t, exe, after)
	assertFile(t, exe+".old", before)
	current, err := InstalledVersion(env)
	if err != nil || current != "0.2.0" {
		t.Fatalf("InstalledVersion = %q, %v; want 0.2.0", current, err)
	}

	if err := Install(env, exe); err != nil {
		t.Fatal(err)
	}
	assertFile(t, exe, after)
	assertFile(t, exe+".old", before)
}

func TestIsNewer(t *testing.T) {
	for _, tc := range []struct {
		candidate, installed string
		want                 bool
	}{
		{"0.1.0", "0.0.0-dev", true},
		{"0.0.0", "0.0.0-dev", true},
		{"0.0.0-dev", "0.0.0", false},
		{"0.0.0-dev", "0.1.0", false},
		{"0.10.0", "0.2.9", true},
		{"1.0.0", "0.99.99", true},
		{"1.2.4", "1.2.3", true},
		{"1.2.3-dev", "1.2.3+release", false},
		{"1.2.3", "1.2.3", false},
	} {
		if got := IsNewer(tc.candidate, tc.installed); got != tc.want {
			t.Errorf("IsNewer(%q, %q) = %v; want %v", tc.candidate, tc.installed, got, tc.want)
		}
	}
}

func TestReplaceExecutable(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "download.exe")
	exe := filepath.Join(dir, exeName)
	before, after := []byte("old executable"), []byte("new executable")
	putFile(t, exe, before)
	putFile(t, exe+".old", []byte("previous backup"))
	putFile(t, source, after)
	if err := replaceExecutable(source, exe, true); err != nil {
		t.Fatal(err)
	}
	assertFile(t, exe, after)
	assertFile(t, exe+".old", before)
}

func TestReplaceExecutableWithRetiredCopyInUse(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "download.exe")
	exe := filepath.Join(dir, exeName)
	before, after := []byte("old executable"), []byte("new executable")
	putFile(t, exe, before)
	putFile(t, exe+".old", []byte("running backup"))
	putFile(t, exe+".stale.old", []byte("stale backup"))
	putFile(t, source, after)

	// An open handle without delete sharing stands in for a running process
	// that maps the retired executable.
	busy, err := os.Open(exe + ".old")
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()

	if err := replaceExecutable(source, exe, true); err != nil {
		t.Fatal(err)
	}
	assertFile(t, exe, after)
	assertFile(t, exe+".old", []byte("running backup"))
	if _, err := os.Stat(exe + ".stale.old"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("stale retired copy still present: %v", err)
	}
	retired, err := filepath.Glob(exe + ".*.old")
	if err != nil || len(retired) != 1 {
		t.Fatalf("retired copies = %v, %v; want one", retired, err)
	}
	assertFile(t, retired[0], before)
}

func TestRemoveRetired(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, exeName)
	putFile(t, exe, []byte("current"))
	putFile(t, exe+".old", []byte("backup"))
	putFile(t, exe+".abc123.old", []byte("unique backup"))
	putFile(t, exe+".busy.old", []byte("running backup"))
	busy, err := os.Open(exe + ".busy.old")
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()

	if err := RemoveRetired(exe); err == nil {
		t.Fatal("expected an error for the copy in use")
	}
	for _, gone := range []string{exe + ".old", exe + ".abc123.old"} {
		if _, err := os.Stat(gone); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s still present: %v", gone, err)
		}
	}
	assertFile(t, exe, []byte("current"))
	assertFile(t, exe+".busy.old", []byte("running backup"))

	busy.Close()
	if err := RemoveRetired(exe); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(exe + ".busy.old"); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("busy copy still present after release: %v", err)
	}
}

func testEnv(t *testing.T) Env {
	t.Helper()
	dir := t.TempDir()
	env := Env{
		ProgramDir: filepath.Join(dir, "Programs", "ModVidDL"),
		DataDir:    filepath.Join(dir, "ModVidDL"),
		RegRoot:    registry.CURRENT_USER,
		RegBase:    `Software\ModVidDL-Test-` + rand.Text(),
	}
	key, _, err := registry.CreateKey(env.RegRoot, env.RegBase, registry.ALL_ACCESS)
	if err != nil {
		t.Skipf("cannot create isolated HKCU test key %s: %v", env.RegBase, err)
	}
	key.Close()
	t.Cleanup(func() {
		if err := deleteTestKey(env.RegRoot, env.RegBase); err != nil {
			t.Errorf("clean up registry test key %s: %v", env.RegBase, err)
		}
	})
	return env
}

func deleteTestKey(root registry.Key, path string) error {
	key, err := registry.OpenKey(root, path, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return err
	}
	children, err := key.ReadSubKeyNames(-1)
	key.Close()
	if err != nil {
		return err
	}
	for _, child := range children {
		if err := deleteTestKey(root, path+`\`+child); err != nil {
			return err
		}
	}
	return registry.DeleteKey(root, path)
}

func openTestKey(t *testing.T, root registry.Key, path string) registry.Key {
	t.Helper()
	key, err := registry.OpenKey(root, path, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func assertString(t *testing.T, key registry.Key, name, want string) {
	t.Helper()
	got, kind, err := key.GetStringValue(name)
	if err != nil || kind != registry.SZ || got != want {
		t.Errorf("registry value %q = %q, kind %d, error %v; want SZ %q", name, got, kind, err, want)
	}
}

func putFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0644); err != nil {
		t.Fatal(err)
	}
}

func assertFile(t *testing.T, path string, want []byte) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("%s: got %d bytes and error %v; want %d expected bytes", path, len(got), err, len(want))
	}
}
