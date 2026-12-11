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
	// The store can hold old roots that Go's strict parser rejects (a negative
	// serial number, for example); they are exported as they are, so only
	// require that most of them parse.
	count, parsed := 0, 0
	for block, rest := pem.Decode(data); block != nil; block, rest = pem.Decode(rest) {
		if block.Type != "CERTIFICATE" {
			t.Fatalf("block %d has type %q", count, block.Type)
		}
		if _, err := x509.ParseCertificate(block.Bytes); err == nil {
			parsed++
		}
		count++
	}
	if parsed < 5 || parsed*2 < count {
		t.Fatalf("only %d of %d exported root certificates parse", parsed, count)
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
