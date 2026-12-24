package protocol

import (
	"encoding/json"
	"testing"
)

func TestParseAction(t *testing.T) {
	const chat = `"chat_jid":"111@s.whatsapp.net"`
	const msg = chat + `,"message_id":"A"`
	cases := []struct {
		cmd, args string
		ok        bool
	}{
		{"chat_permissions", "{" + chat + "}", true},
		{"forward_limit", `{"chat_jid":"1@newsletter","message_id":"A"}`, true},
		{"edit_message", "{" + msg + `,"text":"hola"}`, true},
		{"edit_message", "{" + msg + `,"text":"  "}`, false},
		{"edit_message", `{"chat_jid":"1@newsletter","message_id":"A","text":"x"}`, false},
		{"delete_message", "{" + msg + `,"scope":"me"}`, true},
		{"delete_message", "{" + msg + `,"scope":"all"}`, false},
		{"delete_message", `{"chat_jid":"status@broadcast","message_id":"A","scope":"everyone"}`, false},
		{"pin_message", "{" + msg + `,"duration_s":0}`, true},
		{"pin_message", "{" + msg + `,"duration_s":604800}`, true},
		{"pin_message", "{" + msg + `,"duration_s":60}`, false},
		{"pin_message", "{" + msg + `,"duration_s":2592000}`, false},
		{"message_info", "{" + msg + `,"read_receipts":false}`, true},
		{"message_info", "{" + msg + "}", false},
		{"message_info", "{" + msg + `,"read_receipts":true,"x":1}`, false},
	}
	for _, c := range cases {
		if _, ok := parseAction(c.cmd, json.RawMessage(c.args)); ok != c.ok {
			t.Errorf("%s %s: %v", c.cmd, c.args, ok)
		}
	}
}
