package waclient

import (
	"context"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func chatFixture(t *testing.T) (*Client, types.JID) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	jid := types.NewJID("123", types.DefaultUserServer)
	if _, err := s.Update(jid.String(), func(c *store.Chat) { c.Pinned = true }); err != nil {
		t.Fatal(err)
	}
	return &Client{chats: s}, jid
}

func runChatAction(t *testing.T, c *Client, jid types.JID, action string, fail error) (store.Chat, []appstate.PatchInfo) {
	t.Helper()
	var sent []appstate.PatchInfo
	_, err := c.applyChatAction(context.Background(), jid, protocol.ChatArgs{Action: action}, func(_ context.Context, p appstate.PatchInfo) error {
		sent = append(sent, p)
		return fail
	}, func(context.Context, []*readBatch, types.JID) {})
	if !errors.Is(err, fail) {
		t.Fatal(err)
	}
	chat, err := c.chats.Get(jid.String())
	if err != nil {
		t.Fatal(err)
	}
	return chat, sent
}

func TestChatActionSavesOnlyAfterConfirmation(t *testing.T) {
	c, jid := chatFixture(t)
	offline := errors.New("rejected")
	for _, action := range []string{"mute", "unpin", "archive", "mark_unread"} {
		chat, sent := runChatAction(t, c, jid, action, offline)
		if len(sent) != 1 || chat.Muted || !chat.Pinned || chat.Archived || chat.Unread != 0 {
			t.Fatalf("%s saved without confirmation", action)
		}
	}
	if chat, _ := runChatAction(t, c, jid, "mute", nil); !chat.Muted {
		t.Fatal("not muted")
	}
	if chat, _ := runChatAction(t, c, jid, "mark_unread", nil); chat.Unread != 1 {
		t.Fatal("not unread")
	}
	if chat, _ := runChatAction(t, c, jid, "mark_read", nil); chat.Unread != 0 {
		t.Fatal("not read")
	}
	chat, sent := runChatAction(t, c, jid, "archive", nil)
	if !chat.Archived || chat.Pinned || len(sent) != 1 || len(sent[0].Mutations) != 2 {
		t.Fatal("archive must also unpin")
	}
}
