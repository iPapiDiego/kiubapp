package waclient

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func putReadMessage(t *testing.T, s *store.Store, chat types.JID, id, sender string, ts int64, fromMe bool) {
	t.Helper()
	if err := s.PutMessage(store.Message{
		ID: id, ChatJID: chat.String(), SenderJID: sender, FromMe: fromMe,
		Timestamp: ts, Kind: "text", Reactions: []store.Reaction{},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestUnreadBatchesSelectsNewestInbound(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := types.NewJID("123", types.DefaultUserServer)
	a := types.NewJID("111", types.DefaultUserServer).String()
	b := types.NewJID("222", types.DefaultUserServer).String()
	putReadMessage(t, s, chat, "a1", a, 100, false)
	putReadMessage(t, s, chat, "b1", b, 110, false)
	putReadMessage(t, s, chat, "a2", a, 120, false)
	putReadMessage(t, s, chat, "me1", a, 130, true)
	putReadMessage(t, s, chat, "b2", b, 140, false)
	putReadMessage(t, s, chat, "a3", a, 150, false)
	c := &Client{chats: s}

	batches, marked, exhausted, err := c.unreadBatches(chat, 2)
	if err != nil || marked != 2 || exhausted {
		t.Fatalf("selection = %d %v %v", marked, exhausted, err)
	}
	if len(batches) != 2 {
		t.Fatalf("batches = %d", len(batches))
	}
	got := map[string]bool{}
	for _, batch := range batches {
		for _, id := range batch.ids {
			got[string(id)] = true
		}
		if batch.sender == types.NewJID("111", types.DefaultUserServer) && !batch.latest.Equal(time.Unix(150, 0)) {
			t.Fatal("sender A latest")
		}
	}
	if !got["a3"] || !got["b2"] || got["a2"] || got["b1"] || got["a1"] {
		t.Fatalf("selected ids = %v", got)
	}

	batches, marked, exhausted, err = c.unreadBatches(chat, 10)
	if err != nil || marked != 5 || !exhausted {
		t.Fatalf("full selection = %d %v %v", marked, exhausted, err)
	}
	total := 0
	for _, batch := range batches {
		total += len(batch.ids)
	}
	if total != 5 {
		t.Fatalf("total ids = %d", total)
	}

	if batches, marked, _, err = c.unreadBatches(chat, 0); err != nil || marked != 0 || len(batches) != 0 {
		t.Fatalf("zero selection = %v %d %v", batches, marked, err)
	}
}

func TestMarkReadDoesNothingWithZeroUnread(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 0 }); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatalf("mark_read with no unread: %v", err)
	}
}

func TestMarkReadRequiresConnectionWithUnread(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	sender := types.NewJID("111", types.DefaultUserServer).String()
	putReadMessage(t, c.chats, jid, "a1", sender, 100, false)
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err == nil {
		t.Fatal("mark_read with unread must need a connection")
	}
}
