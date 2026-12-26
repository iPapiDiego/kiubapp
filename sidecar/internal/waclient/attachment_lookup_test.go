package waclient

import (
	"testing"
	"whatsapp-app/sidecar/internal/store"
)

func TestAttachmentLookupOnlyReturnsMatchingChat(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	status := "sent"
	if err := c.chats.PutMessage(store.Message{ID: retryMessageID, ChatJID: "123@s.whatsapp.net", FromMe: true, Kind: "document", ClientID: retryClientID, Status: &status}); err != nil {
		t.Fatal(err)
	}
	data, err := c.lookupAttachment("123@s.whatsapp.net", retryClientID)
	if err != nil || data.(map[string]any)["message"].(store.Message).ID != retryMessageID {
		t.Fatal("matching message unavailable")
	}
	if _, err = c.lookupAttachment("456@s.whatsapp.net", retryClientID); err == nil {
		t.Fatal("other chat exposed")
	}
}
