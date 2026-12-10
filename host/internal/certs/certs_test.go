package certs

import (
	"crypto/x509"
	"encoding/pem"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRootBundle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "certs", "roots.pem")
	got, err := RootBundle(path, time.Hour)
	if err != nil || got != path {
		t.Fatalf("RootBundle = %q, %v", got, err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for block, rest := pem.Decode(data); block != nil; block, rest = pem.Decode(rest) {
		if _, err := x509.ParseCertificate(block.Bytes); err != nil {
			t.Fatalf("certificate %d: %v", count, err)
		}
		count++
	}
	if count < 5 {
		t.Fatalf("only %d root certificates exported", count)
	}

	// A fresh file is reused, not rewritten.
	old := time.Now().Add(-time.Minute)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err := RootBundle(path, time.Hour); err != nil {
		t.Fatal(err)
	}
	if info, _ := os.Stat(path); !info.ModTime().Equal(old) {
		t.Fatal("fresh bundle was rewritten")
	}
}
