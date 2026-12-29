package linkpreview

import (
	"bytes"
	"io"
	"testing"
)

type countingReader struct {
	data  []byte
	reads int
}

func (r *countingReader) Read(p []byte) (int, error) {
	if len(r.data) == 0 {
		return 0, io.EOF
	}
	r.reads++
	n := min(len(p), len(r.data))
	copy(p, r.data[:n])
	r.data = r.data[n:]
	return n, nil
}

// C7: readHTML deja de leer en cuanto ve </head>, aunque el resto sea enorme.
func TestReadHTMLStopsAtEndHead(t *testing.T) {
	src := &countingReader{data: append([]byte("<html><head><title>Corto</title></HEAD>"), bytes.Repeat([]byte("x"), 4<<20)...)}
	data, err := readHTML(src, 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(data, []byte("Corto")) {
		t.Fatalf("datos=%q", data)
	}
	if len(data) > 64<<10 || src.reads > 2 {
		t.Fatalf("leyó %d bytes en %d lecturas", len(data), src.reads)
	}
}

// C7: sin </head> corta exactamente en el límite.
func TestReadHTMLCutsAtLimit(t *testing.T) {
	src := &countingReader{data: bytes.Repeat([]byte("y"), 2<<20)}
	data, err := readHTML(src, 1<<20)
	if err != nil || len(data) != 1<<20 {
		t.Fatalf("len=%d err=%v", len(data), err)
	}
}
