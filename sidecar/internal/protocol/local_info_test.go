package protocol

import "testing"

func TestLocalInfoArgument(t *testing.T) {
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"chat_info","args":{"chat_jid":"12345678@s.whatsapp.net","local_only":true}}`,
		`{"v":1,"id":"1","cmd":"person_info","args":{"jid":"12345678@s.whatsapp.net","local_only":true}}`,
	} {
		if _, err := Parse([]byte(line)); err != nil {
			t.Fatalf("local info rejected: %v", err)
		}
	}
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"chat_info","args":{"chat_jid":"12345678@s.whatsapp.net","local_only":"yes"}}`,
		`{"v":1,"id":"1","cmd":"person_info","args":{"jid":"12345678@s.whatsapp.net","local_only":null}}`,
		`{"v":1,"id":"1","cmd":"chat_avatar_full","args":{"chat_jid":"12345678@s.whatsapp.net","local_only":true}}`,
	} {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("invalid local info accepted")
		}
	}
}
