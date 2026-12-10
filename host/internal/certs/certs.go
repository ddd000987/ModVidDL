// Package certs exports the Windows trusted root certificates as a PEM file.
//
// Tools such as yt-dlp ship their own CA bundles (certifi, curl). Those do not
// trust the roots that HTTPS-inspecting antivirus or corporate proxies add to
// Windows, so downloads fail where the browser works. Pointing the tools at a
// bundle exported from the Windows store makes them trust what Windows trusts.
package certs

import (
	"bytes"
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// RootBundle writes the current user's view of the Windows ROOT store (which
// includes the machine roots) to path as PEM, unless path is younger than
// maxAge. It returns path.
func RootBundle(path string, maxAge time.Duration) (string, error) {
	if info, err := os.Stat(path); err == nil && time.Since(info.ModTime()) < maxAge && info.Size() > 0 {
		return path, nil
	}
	data, err := exportRoots()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), "roots-*.tmp")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	_, writeErr := tmp.Write(data)
	if err := errors.Join(writeErr, tmp.Close()); err != nil {
		return "", err
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		return "", err
	}
	return path, nil
}

func exportRoots() ([]byte, error) {
	name, err := windows.UTF16PtrFromString("ROOT")
	if err != nil {
		return nil, err
	}
	store, err := windows.CertOpenSystemStore(0, name)
	if err != nil {
		return nil, err
	}
	defer windows.CertCloseStore(store, 0)

	var out bytes.Buffer
	var cert *windows.CertContext
	for {
		cert, err = windows.CertEnumCertificatesInStore(store, cert)
		if err != nil {
			break // CRYPT_E_NOT_FOUND ends the enumeration
		}
		der := unsafe.Slice(cert.EncodedCert, cert.Length)
		if err := pem.Encode(&out, &pem.Block{Type: "CERTIFICATE", Bytes: der}); err != nil {
			return nil, err
		}
	}
	if out.Len() == 0 {
		return nil, errors.New("no root certificates found in the Windows store")
	}
	return out.Bytes(), nil
}
