package paths

import (
	"fmt"
	"os"
	"path/filepath"
)

type DataDir string

func Resolve() (DataDir, error) {
	if dir := os.Getenv("MODVIDDL_DATA_DIR"); dir != "" {
		if !filepath.IsAbs(dir) {
			return "", fmt.Errorf("MODVIDDL_DATA_DIR must be absolute")
		}
		return DataDir(filepath.Clean(dir)), nil
	}
	dir := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(dir) {
		return "", fmt.Errorf("LOCALAPPDATA is unavailable")
	}
	return DataDir(filepath.Join(dir, "ModVidDL")), nil
}

func (d DataDir) Bin() string        { return filepath.Join(string(d), "bin") }
func (d DataDir) Jobs() string       { return filepath.Join(string(d), "jobs") }
func (d DataDir) Logs() string       { return filepath.Join(string(d), "logs") }
func (d DataDir) Config() string     { return filepath.Join(string(d), "config.json") }
func (d DataDir) Components() string { return filepath.Join(string(d), "components.json") }
func (d DataDir) CABundle() string   { return filepath.Join(string(d), "certs", "roots.pem") }
