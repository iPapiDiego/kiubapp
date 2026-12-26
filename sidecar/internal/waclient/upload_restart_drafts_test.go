package waclient

import (
	"context"
	"go.mau.fi/whatsmeow/types"
	"testing"
	"whatsapp-app/sidecar/internal/store"
)

func TestPendingMediaAfterRestartRetriesWithSameMessageID(t *testing.T) {
	dir := t.TempDir()
	c, err := Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	jid := types.NewJID("123", types.DefaultUserServer)
	pending := "pending"
	if err = c.chats.PutMessage(store.Message{ID: retryMessageID, ChatJID: jid.String(), FromMe: true, Kind: "document", ClientID: retryClientID, Status: &pending}); err != nil {
		t.Fatal(err)
	}
	c.Close()
	c, err = Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.client = &fakeConnection{}
	onlyStatus(t, c, jid.String(), "failed")
	f := &fakeNet{}
	if _, err = c.sendMediaOnce(context.Background(), jid, retryArgs(t, false), f.net()); err != nil {
		t.Fatal(err)
	}
	onlyStatus(t, c, jid.String(), "sent")
	if f.sends.Load() != 1 {
		t.Fatalf("sends=%d", f.sends.Load())
	}
	if _, err = c.sendMediaOnce(context.Background(), jid, retryArgs(t, false), f.net()); err != nil || f.sends.Load() != 1 {
		t.Fatal("already sent message was resent")
	}
}
