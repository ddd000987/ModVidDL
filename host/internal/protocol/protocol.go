package protocol

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"

	"modviddl/host/internal/buildinfo"
	"modviddl/host/internal/nm"
)

type Request struct {
	ProtocolVersion int             `json:"protocolVersion"`
	ID              string          `json:"id"`
	Type            string          `json:"type"`
	Params          json.RawMessage `json:"params,omitempty"`
}

type Response struct {
	ProtocolVersion int        `json:"protocolVersion"`
	ID              string     `json:"id"`
	Type            string     `json:"type"`
	OK              bool       `json:"ok"`
	Result          any        `json:"result,omitempty"`
	Error           *ErrorInfo `json:"error,omitempty"`
}

type ErrorInfo struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *ErrorInfo) Error() string { return e.Message }

func Fail(code, message string) *ErrorInfo { return &ErrorInfo{Code: code, Message: message} }

type Event struct {
	ProtocolVersion int    `json:"protocolVersion"`
	Event           string `json:"event"`
	Data            any    `json:"data"`
}

type HelloResult struct {
	HostVersion     string            `json:"hostVersion"`
	ProtocolVersion int               `json:"protocolVersion"`
	OS              string            `json:"os"`
	Components      []ComponentStatus `json:"components"`
	Backends        []BackendInfo     `json:"backends"`
}

type Handler func(context.Context, json.RawMessage) (any, error)
type Dispatch map[string]Handler

func Params[T any](fn func(context.Context, T) (any, error)) Handler {
	return func(ctx context.Context, data json.RawMessage) (any, error) {
		var params T
		if len(data) != 0 {
			if data[0] != '{' || json.Unmarshal(data, &params) != nil {
				return nil, Fail("bad_request", "invalid params")
			}
		}
		return fn(ctx, params)
	}
}

func (d Dispatch) Handle(ctx context.Context, message []byte) Response {
	var request struct {
		Request
		ProtocolVersion *int `json:"protocolVersion"`
	}
	response := Response{ProtocolVersion: buildinfo.ProtocolVersion}
	if err := json.Unmarshal(message, &request); err != nil {
		response.Error = Fail("bad_request", "invalid JSON")
		return response
	}
	if request.ID == "" || request.Type == "" || request.ProtocolVersion == nil {
		response.Error = Fail("bad_request", "missing id, type, or protocolVersion")
		return response
	}

	response.ID, response.Type = request.ID, request.Type
	handler := d[request.Type]
	switch {
	case *request.ProtocolVersion != buildinfo.ProtocolVersion:
		response.Error = Fail("protocol_mismatch", "unsupported protocol version")
	case handler == nil:
		response.Error = Fail("unknown_type", "unknown request type: "+request.Type)
	default:
		result, err := handler(ctx, request.Params)
		if err == nil {
			response.OK, response.Result = true, result
		} else if !errors.As(err, &response.Error) {
			response.Error = Fail("internal", err.Error())
		}
	}
	return response
}

type Writer struct {
	output io.Writer
	mu     sync.Mutex
}

func NewWriter(output io.Writer) *Writer { return &Writer{output: output} }

func (w *Writer) Event(name string, data any) error {
	return w.write(Event{ProtocolVersion: buildinfo.ProtocolVersion, Event: name, Data: data})
}

func (w *Writer) Response(response Response) error {
	if probe, ok := response.Result.(ProbeResult); ok {
		// Account for the exact envelope, including the extension's request ID.
		response.Result = Empty{}
		envelope, err := json.Marshal(response)
		if err != nil {
			return err
		}
		probe.Trim(nm.WriteLimit - len(envelope) + 2)
		response.Result = probe
	}
	data, err := json.Marshal(response)
	if err != nil || len(data) >= nm.WriteLimit {
		response.OK, response.Result = false, nil
		response.Error = Fail("internal", "response exceeds the native messaging limit or could not be encoded")
		return w.write(response)
	}
	return w.frame(data)
}

func (w *Writer) write(message any) error {
	data, err := json.Marshal(message)
	if err != nil {
		return fmt.Errorf("encode native message: %w", err)
	}
	return w.frame(data)
}

func (w *Writer) frame(data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return nm.Write(w.output, data)
}

// Trim drops trailing entries and, if necessary, oversized metadata.
func (p *ProbeResult) Trim(limit int) {
	if len(p.Formats) > 200 {
		p.Formats = p.Formats[:200]
	}
	for {
		data, err := json.Marshal(p)
		if err != nil || len(data) < limit {
			return
		}
		switch {
		case len(p.Formats) > 0:
			p.Formats = p.Formats[:len(p.Formats)/2]
		case len(p.Subtitles) > 0:
			p.Subtitles = p.Subtitles[:len(p.Subtitles)/2]
		case p.Thumbnail != "":
			p.Thumbnail = ""
		case p.Title != "":
			p.Title = ""
		default:
			return
		}
	}
}
