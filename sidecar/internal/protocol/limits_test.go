package protocol

import (
	"bytes"
	"strings"
	"testing"
)

func TestOversizedResponseBecomesError(t *testing.T) {
	var out bytes.Buffer
	if err := NewWriter(&out).Success("id-1", strings.Repeat("a", MaxLine)); err != nil {
		t.Fatal(err)
	}
	line := out.String()
	if len(line) > MaxLine || !strings.Contains(line, `"id":"id-1","ok":false`) || !strings.Contains(line, "response_too_large") {
		t.Fatalf("unexpected reply of %d bytes", len(line))
	}
}

func TestOversizedEventIsNotWritten(t *testing.T) {
	var out bytes.Buffer
	if err := NewWriter(&out).Event("message_upsert", strings.Repeat("a", MaxLine)); err == nil || out.Len() != 0 {
		t.Fatalf("err=%v bytes=%d", err, out.Len())
	}
}
