package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func rowEngine(t *testing.T) (*Engine, *[]string) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	seen := &[]string{}
	return &Engine{Store: s, Emit: func(event string, data any) {
		if event == "chat_upsert" {
			c := data.(map[string]any)["chat"].(store.Chat)
			*seen = append(*seen, *c.Last.Status)
		}
	}}, seen
}

func ownRow(t *testing.T, e *Engine, chat types.JID, stored bool) {
	t.Helper()
	pending, row := "pending", "pending"
	if stored {
		if err := e.Store.PutMessage(store.Message{ID: "m1", ChatJID: chat.String(), FromMe: true, Kind: "text", Status: &pending}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.Store.Update(chat.String(), func(c *store.Chat) {
		c.Last = &store.Last{ID: "m1", Preview: "x", Kind: "text", FromMe: true, Timestamp: 1, Status: &row}
	}); err != nil {
		t.Fatal(err)
	}
}

func receive(e *Engine, chat types.JID, kind types.ReceiptType) {
	e.receipt(&events.Receipt{MessageSource: types.MessageSource{Chat: chat, IsGroup: chat.Server == types.GroupServer}, MessageIDs: []types.MessageID{"m1"}, Type: kind})
}

func rowStatus(t *testing.T, e *Engine, chat types.JID) string {
	t.Helper()
	c, err := e.Store.Get(chat.String())
	if err != nil || c.Last == nil || c.Last.Status == nil {
		t.Fatalf("no row: %+v %v", c.Last, err)
	}
	return *c.Last.Status
}

func TestReceiptsAdvanceRowOnceAndNeverRegress(t *testing.T) {
	for _, chat := range []types.JID{types.NewJID("123", types.DefaultUserServer), types.NewJID("1-2", types.GroupServer)} {
		for _, stored := range []bool{true, false} {
			e, seen := rowEngine(t)
			ownRow(t, e, chat, stored)
			for _, k := range []types.ReceiptType{types.ReceiptTypeDelivered, types.ReceiptTypeDelivered, types.ReceiptTypeRead, types.ReceiptTypeDelivered} {
				receive(e, chat, k)
			}
			if got := rowStatus(t, e, chat); got != "read" || len(*seen) != 2 {
				t.Fatalf("stored=%v status=%s upserts=%v", stored, got, *seen)
			}
		}
	}
}

func TestLIDReceiptUpdatesPhoneRow(t *testing.T) {
	e, _ := rowEngine(t)
	pn, lid := types.NewJID("123", types.DefaultUserServer), types.NewJID("999", types.HiddenUserServer)
	e.ResolvePN = func(types.JID) types.JID { return pn }
	ownRow(t, e, pn, true)
	receive(e, lid, types.ReceiptTypeDelivered)
	if got := rowStatus(t, e, pn); got != "delivered" {
		t.Fatal(got)
	}
}

func TestSelfChatOwnDeviceReceipts(t *testing.T) {
	own, other := types.NewJID("555", types.DefaultUserServer), types.NewJID("123", types.DefaultUserServer)
	e, _ := rowEngine(t)
	e.OwnJID = func() types.JID { return own }
	ownRow(t, e, own, true)
	ownRow(t, e, other, true)
	receive(e, other, types.ReceiptTypeSender)
	if got := rowStatus(t, e, other); got != "pending" {
		t.Fatal("sender receipt advanced another chat: " + got)
	}
	for _, step := range []struct {
		kind types.ReceiptType
		want string
	}{{types.ReceiptTypeSender, "delivered"}, {types.ReceiptTypeReadSelf, "read"}} {
		receive(e, own, step.kind)
		if got := rowStatus(t, e, own); got != step.want {
			t.Fatalf("%s: %s", step.want, got)
		}
	}
}
