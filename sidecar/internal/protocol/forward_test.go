package protocol

import (
	"encoding/json"
	"testing"
)

func TestForwardCommandValidatesEveryDestination(t *testing.T) {
	ok := func(cmd string, args map[string]any) bool {
		raw, err := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": cmd, "args": args})
		if err != nil {
			t.Fatal(err)
		}
		_, fault := Parse(raw)
		return fault == nil
	}
	forward := func(to string) map[string]any {
		return map[string]any{"chat_jid": "111@s.whatsapp.net", "message_id": "A", "to_jid": to, "client_id": "a4d278af-4338-4c13-9861-8902f7d0f40e"}
	}
	for _, to := range []string{"222@s.whatsapp.net", "222@lid", "120363000000000001@g.us"} {
		if !ok("forward_message", forward(to)) {
			t.Fatalf("rejected %s", to)
		}
	}
	for _, to := range []string{"120363000000000001@newsletter", "status@broadcast", "123@broadcast", "x", ""} {
		if ok("forward_message", forward(to)) {
			t.Fatalf("accepted %q", to)
		}
	}
	if !ok("forward_blocked", map[string]any{}) || ok("forward_blocked", map[string]any{"x": 1}) {
		t.Fatal("forward_blocked arguments")
	}
	reply := func(chat, group string) map[string]any {
		return map[string]any{"chat_jid": chat, "text": "a", "reply_to": "A", "client_id": "a4d278af-4338-4c13-9861-8902f7d0f40e", "reply_chat_jid": group}
	}
	if !ok("send_text", reply("222@s.whatsapp.net", "120363000000000001@g.us")) {
		t.Fatal("private reply rejected")
	}
	if ok("send_text", reply("222@s.whatsapp.net", "333@s.whatsapp.net")) || ok("send_text", reply("120363000000000002@g.us", "120363000000000001@g.us")) {
		t.Fatal("private reply accepted outside a person chat")
	}
}
