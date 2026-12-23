package protocol

import (
	"encoding/json"
	"testing"
)

const testClientID = "550e8400-e29b-41d4-a716-446655440000"

func parseArgs(t *testing.T, cmd string, args map[string]any) *Error {
	t.Helper()
	b, err := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": cmd, "args": args})
	if err != nil {
		t.Fatal(err)
	}
	_, problem := Parse(b)
	return problem
}

func readJIDCommands(jid string) []struct {
	cmd  string
	args map[string]any
} {
	return []struct {
		cmd  string
		args map[string]any
	}{
		{"chat_avatar", map[string]any{"jid": jid}},
		{"messages_list", map[string]any{"chat_jid": jid, "limit": 50, "before": nil}},
		{"mark_read", map[string]any{"chat_jid": jid}},
		{"message_thumb", map[string]any{"chat_jid": jid, "message_id": "m1"}},
		{"media_download", map[string]any{"chat_jid": jid, "message_id": "m1"}},
		{"gallery_list", map[string]any{"kinds": []string{"image"}, "chat_jid": jid, "before": nil, "limit": 100}},
	}
}

func writeJIDCommands(jid string) []struct {
	cmd  string
	args map[string]any
} {
	return []struct {
		cmd  string
		args map[string]any
	}{
		{"send_text", map[string]any{"chat_jid": jid, "text": "hola", "reply_to": nil, "client_id": testClientID}},
		{"react", map[string]any{"chat_jid": jid, "message_id": "m1", "emoji": "👍"}},
		{"set_typing", map[string]any{"chat_jid": jid, "typing": true}},
		{"subscribe_presence", map[string]any{"chat_jid": jid}},
		{"star", map[string]any{"chat_jid": jid, "message_id": "m1", "starred": true}},
		{"send_media", map[string]any{"chat_jid": jid, "path": "/tmp/a", "kind": "image", "caption": nil, "reply_to": nil, "client_id": testClientID}},
		{"status_reply", map[string]any{"jid": jid, "id": "s1", "text": "hola", "client_id": testClientID}},
	}
}

func TestReadCommandsAcceptChannelsAndBroadcasts(t *testing.T) {
	for _, jid := range []string{"123@newsletter", "123@broadcast", "51912942303@broadcast"} {
		for _, tc := range readJIDCommands(jid) {
			if err := parseArgs(t, tc.cmd, tc.args); err != nil {
				t.Fatalf("%s rejected %s: %v", tc.cmd, jid, err)
			}
		}
	}
	for _, jid := range []string{"status@broadcast", "abc@newsletter", "abc@broadcast", "123:1@newsletter"} {
		for _, tc := range readJIDCommands(jid) {
			if err := parseArgs(t, tc.cmd, tc.args); err == nil {
				t.Fatalf("%s accepted invalid %s", tc.cmd, jid)
			}
		}
	}
}

func TestWriteCommandsRejectChannelsAndBroadcasts(t *testing.T) {
	for _, jid := range []string{"123@newsletter", "123@broadcast"} {
		for _, tc := range writeJIDCommands(jid) {
			if err := parseArgs(t, tc.cmd, tc.args); err == nil {
				t.Fatalf("%s accepted %s", tc.cmd, jid)
			}
		}
	}
	for _, jid := range []string{"123@s.whatsapp.net", "123@lid", "123@g.us", "123-456@g.us"} {
		for _, tc := range writeJIDCommands(jid) {
			if err := parseArgs(t, tc.cmd, tc.args); err != nil {
				t.Fatalf("%s rejected %s: %v", tc.cmd, jid, err)
			}
		}
	}
}
