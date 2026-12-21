package waclient

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestLocalReadsDoNotWaitForAliasResolution(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	lid := "123@lid"
	if _, err := c.chats.Update(lid, func(chat *store.Chat) { chat.Last = &store.Last{Timestamp: 1, Preview: "synthetic"} }); err != nil {
		t.Fatal(err)
	}
	if err := c.chats.PutMessage(store.Message{ID: "m", ChatJID: lid, Timestamp: 1, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	started, release := make(chan struct{}), make(chan struct{})
	c.syncer.ResolvePN = func(types.JID) types.JID { close(started); <-release; return types.JID{} }
	c.startLocalLIDRecovery()
	defer close(release)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("alias resolution did not start")
	}
	done := make(chan error, 1)
	go func() {
		_, err := c.Chats(store.Query{Filter: "all", Limit: 50})
		if err == nil {
			limit := 50
			_, err = c.Conversation("messages_list", protocol.Conversation{ChatJID: lid, Limit: &limit})
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("local reads waited for alias resolution")
	}
}
