package nm

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	var stream bytes.Buffer
	messages := [][]byte{[]byte(`{"type":"hello"}`), []byte(`{"text":"測試"}`)}
	for _, message := range messages {
		if err := Write(&stream, message); err != nil {
			t.Fatal(err)
		}
	}
	for _, want := range messages {
		got, err := Read(&stream)
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("Read() = %q, %v; want %q", got, err, want)
		}
	}
	if _, err := Read(&stream); err != io.EOF {
		t.Fatalf("expected EOF, got %v", err)
	}
}

func TestSizeLimits(t *testing.T) {
	var stream bytes.Buffer
	if err := Write(&stream, make([]byte, 1<<20)); err == nil || stream.Len() != 0 {
		t.Fatalf("expected a write limit error without output, got %v and %d bytes", err, stream.Len())
	}
	if err := Write(io.Discard, make([]byte, (1<<20)-1)); err != nil {
		t.Fatal(err)
	}
	header := binary.LittleEndian.AppendUint32(nil, ^uint32(0))
	if _, err := Read(bytes.NewReader(header)); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("expected unexpected EOF for a large prefix with no body, got %v", err)
	}
}

func TestShortReads(t *testing.T) {
	for _, frame := range [][]byte{{1}, {2, 0, 0, 0}, {2, 0, 0, 0, '{'}} {
		if _, err := Read(bytes.NewReader(frame)); !errors.Is(err, io.ErrUnexpectedEOF) {
			t.Errorf("Read(%v) = %v; want %v", frame, err, io.ErrUnexpectedEOF)
		}
	}
}
