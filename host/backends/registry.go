package backends

import "modviddl/host/backends/ytdlp"

var registry = []Backend{ytdlp.Backend{}}

func Find(id string) (Backend, bool) {
	for _, backend := range registry {
		if backend.ID() == id {
			return backend, true
		}
	}
	return nil, false
}

func All() []Backend { return append([]Backend(nil), registry...) }
