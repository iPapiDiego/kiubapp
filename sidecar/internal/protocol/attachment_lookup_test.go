package protocol

import "testing"

func TestAttachmentLookupArguments(t *testing.T) {
	if _, e := Parse([]byte(`{"v":1,"id":"1","cmd":"attachment_lookup","args":{"chat_jid":"123@s.whatsapp.net","client_id":"a4d278af-4338-4c13-9861-8902f7d0f40e"}}`)); e != nil {
		t.Fatal("valid lookup rejected")
	}
	if _, e := Parse([]byte(`{"v":1,"id":"1","cmd":"attachment_lookup","args":{"chat_jid":"123@s.whatsapp.net","client_id":"bad"}}`)); e == nil {
		t.Fatal("invalid lookup accepted")
	}
}
