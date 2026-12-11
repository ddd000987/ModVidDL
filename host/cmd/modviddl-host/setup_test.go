package main

import (
	"testing"

	"modviddl/host/internal/buildinfo"
)

func TestChooseStart(t *testing.T) {
	version := buildinfo.Version
	buildinfo.Version = "0.2.0"
	t.Cleanup(func() { buildinfo.Version = version })

	cases := []struct {
		name      string
		exists    bool
		installed string
		sameFile  bool
		want      startPage
	}{
		{"not installed", false, "", false, startInstall},
		{"exe without uninstall entry", true, "", false, startInstall},
		{"older installed", true, "0.1.0", false, startUpgrade},
		{"same version", true, "0.2.0", false, startStatus},
		{"newer installed", true, "0.3.0", false, startStatus},
		{"running the installed exe", true, "0.1.0", true, startStatus},
	}
	for _, c := range cases {
		if got := chooseStart(c.exists, c.installed, c.sameFile); got != c.want {
			t.Errorf("%s: got %d, want %d", c.name, got, c.want)
		}
	}
}
