package main

import (
	"encoding/json"
	"io"
	"log"
	"os"
	"reflect"
	"testing"

	"modviddl/host/backends"
	"modviddl/host/internal/paths"
	"modviddl/host/internal/protocol"
)

func TestHelloHandler(t *testing.T) {
	store, err := newJobStore(paths.DataDir(t.TempDir()), log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	request, err := os.ReadFile("../../../protocol/fixtures/hello.request.json")
	if err != nil {
		t.Fatal(err)
	}
	response := handlers(store, nil).Handle(t.Context(), request)
	result, ok := response.Result.(protocol.HelloResult)
	if !response.OK || response.ID != "1" || !ok || result.OS != "windows" || result.HostVersion == "" {
		t.Fatalf("hello response: %+v", response)
	}
	expected := []protocol.ComponentStatus{{ID: "yt-dlp"}, {ID: "ffmpeg"}, {ID: "deno"}}
	if !reflect.DeepEqual(result.Components, expected) || len(result.Backends) != len(backends.All()) {
		t.Fatalf("hello inventory: %+v", result)
	}
	for _, info := range result.Backends {
		backend, ok := backends.Find(info.ID)
		if !ok || !reflect.DeepEqual(info.Components, backend.Components()) {
			t.Fatalf("hello backend: %+v", info)
		}
	}
}

func TestHandlerValidation(t *testing.T) {
	store, err := newJobStore(paths.DataDir(t.TempDir()), log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	dispatch := handlers(store, nil)
	for _, test := range []struct{ method, params, code string }{
		{"components.ensure", `{"backends":["missing"]}`, "bad_request"},
		{"components.prune", `{}`, "bad_request"},
		{"components.update", `{"ids":["missing"]}`, "bad_request"},
		{"config.set", `{"downloadDir":"relative"}`, "bad_request"},
		{"config.set", `{"maxConcurrent":6}`, "bad_request"},
		{"probe", `{"url":"https://example.com","backend":"yt-dlp"}`, "component_missing"},
		{"job.cancel", `{"id":"j_nope"}`, "not_found"},
		{"job.reveal", `{"id":"../config"}`, "not_found"},
	} {
		t.Run(test.method+test.params, func(t *testing.T) {
			input, err := json.Marshal(protocol.Request{ID: "1", Type: test.method, Params: json.RawMessage(test.params)})
			if err != nil {
				t.Fatal(err)
			}
			response := dispatch.Handle(t.Context(), input)
			if response.Error == nil || response.Error.Code != test.code {
				t.Fatalf("response: %+v", response)
			}
		})
	}
}
