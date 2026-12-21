package waclient

import (
	"go.mau.fi/whatsmeow/types"
	"testing"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestExhaustedEmptyUnreadClearsOnlySnapshot(t *testing.T) {
	if got := remainingUnread(3, 3, 0, true); got != 0 {
		t.Fatalf("got %d unread, want 0", got)
	}
	if got := remainingUnread(4, 3, 0, true); got != 4 {
		t.Fatalf("discarded newly arrived unread: %d", got)
	}
}

func TestEmptyUnreadDoesNotRequireConnection(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 3 }); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	chat, err := c.chats.Get(jid.String())
	if err != nil || chat.Unread != 0 {
		t.Fatal("unread count not cleared")
	}
}
