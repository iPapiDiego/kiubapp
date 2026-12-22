package protocol

import (
	"encoding/json"
	"testing"
)

func TestSearchAndAroundValidation(t *testing.T) {
	for _, tc := range []struct {
		cmd   string
		args  map[string]any
		valid bool
	}{
		{"messages_search", map[string]any{"chat_jid": "123@s.whatsapp.net", "text": "  Camión  ", "limit": 100, "before": nil}, true},
		{"messages_search", map[string]any{"chat_jid": "123@s.whatsapp.net", "text": " a ", "limit": 20, "before": nil}, false},
		{"messages_search", map[string]any{"chat_jid": "123@s.whatsapp.net", "text": "abc", "limit": 101, "before": nil}, false},
		{"messages_around", map[string]any{"chat_jid": "123@s.whatsapp.net", "message_id": "abc", "limit": 1}, true},
		{"messages_around", map[string]any{"chat_jid": "123@s.whatsapp.net", "message_id": "", "limit": 1}, false},
	} {
		line, err := json.Marshal(map[string]any{"v": 1, "id": "request", "cmd": tc.cmd, "args": tc.args})
		if err != nil {
			t.Fatal(err)
		}
		cmd, problem := Parse(line)
		if (problem == nil) != tc.valid {
			t.Fatalf("%s valid=%v: %+v", tc.cmd, tc.valid, problem)
		}
		if tc.valid && tc.cmd == "messages_search" && *cmd.Conversation.Text != "Camión" {
			t.Fatal("search was not trimmed")
		}
	}
}
