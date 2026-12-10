package backends

import "modviddl/host/internal/backendapi"

// Aliases let implementations import the interface types without importing the registry.
type Env = backendapi.Env
type Backend = backendapi.Backend
type Update = backendapi.Update
