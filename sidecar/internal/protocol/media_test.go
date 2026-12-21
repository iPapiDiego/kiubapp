package protocol

import (
	"encoding/json"
	"testing"
)

func TestMediaArguments(t *testing.T) {
	cases := []struct {
		cmd   string
		args  map[string]any
		valid bool
	}{
		{"gallery_list", map[string]any{"kinds": []string{"image", "video"}, "chat_jid": nil, "before": nil, "limit": 100}, true},
		{"gallery_list", map[string]any{"kinds": []string{"image", "image"}, "chat_jid": nil, "before": nil, "limit": 100}, false},
		{"gallery_list", map[string]any{"kinds": []string{"image"}, "chat_jid": nil, "before": nil, "limit": 101}, false},
		{"star", map[string]any{"chat_jid": "123@lid", "message_id": "x", "starred": true}, true},
		{"media_download", map[string]any{"chat_jid": "bad@lid", "message_id": "x"}, false},
		{"send_media", map[string]any{"chat_jid": "123@lid", "path": "/tmp/a", "kind": "image", "caption": nil, "reply_to": nil, "client_id": "550e8400-e29b-41d4-a716-446655440000"}, true},
		{"send_media", map[string]any{"chat_jid": "123@lid", "path": "/tmp/a", "kind": "script", "caption": nil, "reply_to": nil, "client_id": "550e8400-e29b-41d4-a716-446655440000"}, false},
	}
	for _, tc := range cases {
		b, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": tc.cmd, "args": tc.args})
		_, err := Parse(b)
		if (err == nil) != tc.valid {
			t.Fatalf("unexpected validation for %s", tc.cmd)
		}
	}
}
