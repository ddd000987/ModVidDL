package protocol

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/nm"
)

const fixturesDir = "../../../protocol/fixtures"

func TestFixtures(t *testing.T) {
	requests := map[string]func() any{
		"hello": makeType[Empty], "config.get": makeType[Empty], "config.set": makeType[ConfigPatch],
		"components.status": makeType[Empty], "components.ensure": makeType[EnsureParams], "components.update": makeType[IDsParams],
		"components.prune": makeType[PruneParams], "probe": makeType[ProbeParams], "job.start": makeType[StartParams],
		"job.list": makeType[Empty], "job.cancel": makeType[IDParams], "job.remove": makeType[IDsParams], "job.reveal": makeType[IDParams],
	}
	results := map[string]func() any{
		"hello": makeType[HelloResult], "config.get": makeType[Config], "config.set": makeType[Config],
		"components.status": makeType[ComponentResult], "components.ensure": makeType[ComponentResult], "components.update": makeType[UpdateResult],
		"components.prune": makeType[PruneResult], "probe": makeType[ProbeResult], "job.start": makeType[JobResult],
		"job.list": makeType[ListResult], "job.cancel": makeType[JobResult], "job.remove": makeType[RemoveResult], "job.reveal": makeType[Empty],
	}
	events := map[string]func() any{"job.updated": makeType[JobResult], "components.progress": makeType[ComponentProgress]}
	files, err := filepath.Glob(filepath.Join(fixturesDir, "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatalf("locate fixtures: %v, %d files", err, len(files))
	}
	for _, file := range files {
		t.Run(filepath.Base(file), func(t *testing.T) {
			data, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			var message any
			switch {
			case strings.Contains(file, ".request."):
				var request Request
				decode(t, data, &request)
				if request.ProtocolVersion != buildinfo.ProtocolVersion || request.ID == "" || requests[request.Type] == nil {
					t.Fatalf("invalid request: %+v", request)
				}
				if len(request.Params) != 0 {
					params := requests[request.Type]()
					decode(t, request.Params, params)
					request.Params = encode(t, params)
				}
				message = request
			case strings.Contains(file, ".response."):
				var envelope struct {
					Response
					Result json.RawMessage `json:"result"`
				}
				decode(t, data, &envelope)
				response := envelope.Response
				if response.ProtocolVersion != buildinfo.ProtocolVersion || response.OK != (response.Error == nil) || response.OK != (len(envelope.Result) != 0) {
					t.Fatalf("invalid response: %+v", response)
				}
				if response.OK {
					response.Result = results[response.Type]()
					decode(t, envelope.Result, response.Result)
				}
				message = response
			case strings.Contains(file, ".event."):
				var envelope struct {
					Event
					Data json.RawMessage `json:"data"`
				}
				decode(t, data, &envelope)
				event := envelope.Event
				if event.ProtocolVersion != buildinfo.ProtocolVersion || events[event.Event] == nil {
					t.Fatalf("invalid event: %+v", event)
				}
				event.Data = events[event.Event]()
				decode(t, envelope.Data, event.Data)
				message = event
			default:
				t.Fatalf("unknown fixture kind: %s", file)
			}
			encoded := encode(t, message)
			var got, want any
			decode(t, encoded, &got)
			decode(t, data, &want)
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("round trip changed fixture: %s", encoded)
			}
		})
	}
}

func makeType[T any]() any { return new(T) }

func encode(t *testing.T, value any) []byte {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}

func decode(t *testing.T, data []byte, value any) {
	t.Helper()
	if err := json.Unmarshal(data, value); err != nil {
		t.Fatal(err)
	}
}

func TestDispatchErrors(t *testing.T) {
	dispatch := Dispatch{"hello": Params(func(context.Context, Empty) (any, error) { return Empty{}, nil })}
	tests := []struct{ input, id, code string }{
		{`{"broken":`, "", "bad_request"},
		{`{"protocolVersion":0,"type":"hello"}`, "", "bad_request"},
		{`{"protocolVersion":0,"id":"1"}`, "", "bad_request"},
		{`{"id":"1","type":"hello"}`, "", "bad_request"},
		{`{"protocolVersion":1,"id":"1","type":"hello"}`, "1", "protocol_mismatch"},
		{`{"protocolVersion":0,"id":"2","type":"does.not.exist"}`, "2", "unknown_type"},
		{`{"protocolVersion":0,"id":"3","type":"hello","params":[]}`, "3", "bad_request"},
	}
	for _, test := range tests {
		response := dispatch.Handle(t.Context(), []byte(test.input))
		if response.ID != test.id || response.OK || response.Error == nil || response.Error.Code != test.code {
			t.Errorf("dispatch %s: %+v", test.input, response)
		}
	}
}

func TestProbeResponseLimitIncludesEnvelope(t *testing.T) {
	var stream bytes.Buffer
	probe := ProbeResult{Title: "title", Formats: []Format{{ID: strings.Repeat("<", nm.WriteLimit/6), Ext: "mp4", Kind: "av"}}, Subtitles: []Subtitle{}}
	// The result itself fits. The lengthy request ID puts the original envelope over the limit.
	probe.Formats[0].ID = probe.Formats[0].ID[:len(probe.Formats[0].ID)-100]
	response := Response{ID: strings.Repeat("X", 2000), Type: "probe", OK: true, Result: probe}
	if len(encode(t, probe)) >= nm.WriteLimit || len(encode(t, response)) < nm.WriteLimit {
		t.Fatal("invalid test setup")
	}
	if err := NewWriter(&stream).Response(response); err != nil {
		t.Fatal(err)
	}
	frame, err := nm.Read(&stream)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Response
		Result ProbeResult `json:"result"`
	}
	decode(t, frame, &got)
	if !got.OK || got.ID != response.ID || got.Result.Title != "title" || len(got.Result.Formats) != 0 || len(frame) >= nm.WriteLimit {
		t.Fatal("probe response was not trimmed to the wire limit")
	}
}
