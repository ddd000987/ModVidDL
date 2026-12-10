package nm

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
)

const WriteLimit = 1 << 20

func Read(r io.Reader) ([]byte, error) {
	var header [4]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return nil, err
	}
	size := binary.LittleEndian.Uint32(header[:])
	// Grow as bytes arrive so a large length prefix by itself cannot allocate gigabytes.
	var message bytes.Buffer
	if _, err := io.CopyN(&message, r, int64(size)); err != nil {
		if err == io.EOF {
			err = io.ErrUnexpectedEOF
		}
		return nil, err
	}
	return message.Bytes(), nil
}

func Write(w io.Writer, message []byte) error {
	if len(message) >= WriteLimit {
		return fmt.Errorf("native message size %d must be below %d bytes", len(message), WriteLimit)
	}
	var header [4]byte
	binary.LittleEndian.PutUint32(header[:], uint32(len(message)))
	for _, part := range [][]byte{header[:], message} {
		n, err := w.Write(part)
		if err != nil {
			return err
		}
		if n != len(part) {
			return io.ErrShortWrite
		}
	}
	return nil
}
