package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestF5Validation(t *testing.T) {
	cases := []struct {
		cmd  string
		args map[string]any
		ok   bool
	}{
		{"profile_set_name", map[string]any{"name": strings.Repeat("é", 25)}, true},
		{"profile_set_name", map[string]any{"name": strings.Repeat("é", 26)}, false},
		{"profile_set_name", map[string]any{"name": ""}, false},
		{"profile_set_about", map[string]any{"about": strings.Repeat("a", 139)}, true},
		{"profile_set_about", map[string]any{"about": strings.Repeat("a", 140)}, false},
		{"status_post_text", map[string]any{"text": strings.Repeat("a", 700), "background": "#aabbcc", "client_id": "550e8400-e29b-41d4-a716-446655440000"}, true},
		{"status_post_text", map[string]any{"text": strings.Repeat("a", 701), "background": "#aabbcc", "client_id": "550e8400-e29b-41d4-a716-446655440000"}, false},
		{"status_post_text", map[string]any{"text": "a", "background": "javascript", "client_id": "550e8400-e29b-41d4-a716-446655440000"}, false},
		{"calls_list", map[string]any{"before": nil, "limit": 101}, false},
	}
	for _, tc := range cases {
		b, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": tc.cmd, "args": tc.args})
		_, err := Parse(b)
		if (err == nil) != tc.ok {
			t.Fatalf("unexpected validation for %s", tc.cmd)
		}
	}
}
