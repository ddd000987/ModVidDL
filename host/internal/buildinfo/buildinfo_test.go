package buildinfo

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"os"
	"testing"
)

func TestExtensionID(t *testing.T) {
	data, err := os.ReadFile("../../../protocol/extension-id.json")
	if err != nil {
		t.Fatal(err)
	}
	var extension struct {
		Key string `json:"key"`
		ID  string `json:"id"`
	}
	if err := json.Unmarshal(data, &extension); err != nil {
		t.Fatal(err)
	}
	if extension.ID != ExtensionID {
		t.Fatalf("fixture ID %q differs from build ID %q", extension.ID, ExtensionID)
	}
	der, err := base64.StdEncoding.DecodeString(extension.Key)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(der)
	var id [32]byte
	for i, b := range hash[:16] {
		id[2*i] = 'a' + b>>4
		id[2*i+1] = 'a' + b&0xf
	}
	if string(id[:]) != ExtensionID {
		t.Fatalf("derived ID %q differs from build ID %q", id, ExtensionID)
	}
}
