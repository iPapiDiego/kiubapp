package waclient

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type receiptDouble struct {
	connection
	kinds []types.ReceiptType
}

func (d *receiptDouble) isConnected() bool { return true }
func (d *receiptDouble) disconnect()       {}
func (d *receiptDouble) markRead(_ context.Context, _ []types.MessageID, _ time.Time, _, _ types.JID, kind ...types.ReceiptType) error {
	d.kinds = append(d.kinds, kind...)
	return nil
}

func TestOpeningChatWithReceiptsOffSendsReadSelf(t *testing.T) {
	d := &receiptDouble{}
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = d
	jid := types.NewJID("123", types.DefaultUserServer)
	putReadMessage(t, c.chats, jid, "a1", jid.String(), 100, false)
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	off := false
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String(), ReadReceipts: &off}); err != nil {
		t.Fatal(err)
	}
	if len(d.kinds) != 1 || d.kinds[0] != types.ReceiptTypeReadSelf {
		t.Fatalf("kinds = %v", d.kinds)
	}
}

type receiptRecord struct {
	chat, sender types.JID
	kind         []types.ReceiptType
	ids          int
}

func TestReadReceiptsOffOnlyTellsOwnDevices(t *testing.T) {
	off, on := false, true
	chat := types.NewJID("34600000001", types.DefaultUserServer)
	for name, tc := range map[string]struct {
		setting *bool
		self    bool
	}{"sin dato": {nil, false}, "encendida": {&on, false}, "apagada": {&off, true}} {
		for _, target := range []types.JID{chat, types.StatusBroadcastJID} {
			var sent []receiptRecord
			send := func(_ context.Context, ids []types.MessageID, _ time.Time, to, sender types.JID, kind ...types.ReceiptType) error {
				sent = append(sent, receiptRecord{to, sender, kind, len(ids)})
				return nil
			}
			batches := []*readBatch{{sender: chat, ids: make([]types.MessageID, 150)}}
			if err := sendReadBatches(context.Background(), send, batches, target, tc.setting); err != nil {
				t.Fatal(err)
			}
			if len(sent) != 2 || sent[0].ids != 100 || sent[1].ids != 50 || sent[0].chat != target || sent[0].sender != chat {
				t.Fatalf("%s: %v", name, sent)
			}
			for _, r := range sent {
				self := len(r.kind) == 1 && r.kind[0] == types.ReceiptTypeReadSelf
				if self != tc.self || !tc.self && len(r.kind) != 0 {
					t.Fatalf("%s: kind = %v", name, r.kind)
				}
			}
		}
	}
}
