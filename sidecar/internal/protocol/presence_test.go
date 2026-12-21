package protocol

import "testing"

func TestSetPresenceValidation(t *testing.T) {
	good := `{"v":1,"id":"1","cmd":"set_presence","args":{"available":true}}`
	command, err := Parse([]byte(good))
	if err != nil || command.Conversation.Available == nil || !*command.Conversation.Available {
		t.Fatalf("valid presence rejected: %v", err)
	}
	for _, bad := range []string{
		`{"v":1,"id":"1","cmd":"set_presence","args":{}}`,
		`{"v":1,"id":"1","cmd":"set_presence","args":{"available":"yes"}}`,
		`{"v":1,"id":"1","cmd":"set_presence","args":{"available":true,"chat_jid":"123@lid"}}`,
	} {
		if _, err := Parse([]byte(bad)); err == nil {
			t.Fatalf("invalid presence accepted: %s", bad)
		}
	}
	subscribe := `{"v":1,"id":"1","cmd":"subscribe_presence","args":{"chat_jid":"123@lid"}}`
	if _, err := Parse([]byte(subscribe)); err != nil {
		t.Fatalf("subscribe_presence rejected: %v", err)
	}
}
