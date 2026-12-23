package protocol

import "testing"

func TestMessagesOlderValidation(t *testing.T) {
	for _, jid := range []string{"123@s.whatsapp.net", "123@lid", "123@g.us", "55@newsletter"} {
		if err := parseArgs(t, "messages_older", map[string]any{"chat_jid": jid}); err != nil {
			t.Fatalf("messages_older rejected %s: %v", jid, err)
		}
	}
	if err := parseArgs(t, "messages_older", map[string]any{"chat_jid": "bad"}); err == nil {
		t.Fatal("invalid jid accepted")
	}
	if err := parseArgs(t, "messages_older", map[string]any{"chat_jid": "123@s.whatsapp.net", "limit": 50}); err == nil {
		t.Fatal("extra field accepted")
	}
}
