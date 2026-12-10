package i18n

import (
	"maps"
	"slices"
	"testing"
)

func TestLocaleKeys(t *testing.T) {
	en := slices.Sorted(maps.Keys(read("en")))
	zh := slices.Sorted(maps.Keys(read("zh_TW")))
	if len(en) == 0 || !slices.Equal(en, zh) {
		t.Fatalf("English keys %v differ from Traditional Chinese keys %v", en, zh)
	}
}

func TestFallback(t *testing.T) {
	catalog := load("zh_TW")
	if got := catalog.Text("updated", map[string]string{"version": "1.2.3"}); got != "已更新至 v1.2.3" {
		t.Errorf("localized message = %q", got)
	}
	delete(catalog.local, "updated")
	if got := catalog.Text("updated", map[string]string{"version": "1.2.3"}); got != "Updated to v1.2.3" {
		t.Errorf("English fallback = %q", got)
	}
	if got := catalog.Text("missing", nil); got != "missing" {
		t.Errorf("missing key fallback = %q", got)
	}
}

func TestLanguageSelection(t *testing.T) {
	for _, id := range []uint16{0x0404, 0x0C04, 0x1404} {
		if got := languageForID(id); got != "zh_TW" {
			t.Errorf("languageForID(%#04x) = %q", id, got)
		}
	}
	for _, id := range []uint16{0x0409, 0x0804} {
		if got := languageForID(id); got != "en" {
			t.Errorf("languageForID(%#04x) = %q", id, got)
		}
	}
}
