package protocol

import "testing"

func TestDraftCommands(t *testing.T) {
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"draft_get","args":{"chat_jid":"1@s.whatsapp.net"}}`,
		`{"v":1,"id":"1","cmd":"draft_put","args":{"chat_jid":"1@s.whatsapp.net","text":"hola","mentions":[]}}`,
		`{"v":1,"id":"1","cmd":"draft_delete","args":{"chat_jid":"1@s.whatsapp.net"}}`,
	} {
		if _, err := Parse([]byte(line)); err != nil {
			t.Fatal("valid draft command rejected")
		}
	}
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"draft_get","args":{"chat_jid":"bad"}}`,
		`{"v":1,"id":"1","cmd":"draft_put","args":{"chat_jid":"1@s.whatsapp.net","text":"hi","mentions":null}}`,
		`{"v":1,"id":"1","cmd":"draft_put","args":{"chat_jid":"1@s.whatsapp.net","text":"hi","mentions":[],"extra":1}}`,
	} {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("invalid draft command accepted")
		}
	}
}
