//go:build fake

package backends

import "modviddl/host/backends/fake"

func init() { registry = append(registry, fake.Backend{}) }
