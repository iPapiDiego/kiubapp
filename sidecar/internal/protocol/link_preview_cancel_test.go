package protocol

import (
	"encoding/json"
	"testing"
)

func TestLinkPreviewCancellationProtocol(t *testing.T) {
	const id = "0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90"
	for _, tc := range []struct {
		cmd   string
		args  map[string]any
		valid bool
	}{
		{"link_preview", map[string]any{"url": "https://example.com", "request_id": id}, true},
		{"link_preview_cancel", map[string]any{"request_id": id}, true},
		{"link_preview_cancel", map[string]any{"request_id": "invalido"}, false},
		{"link_preview_cancel", map[string]any{"request_id": id, "title": "falso"}, false},
	} {
		line, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": tc.cmd, "args": tc.args})
		c, problem := Parse(line)
		if (problem == nil) != tc.valid {
			t.Fatalf("%s: %+v", tc.cmd, problem)
		}
		if tc.valid && c.PreviewRequestID != id {
			t.Fatal("no llegó el identificador")
		}
	}
}
