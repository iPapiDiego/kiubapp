package waclient

import (
	"context"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type rows struct{ seen []store.Last }

func (r *rows) emit(event string, data any) {
	if event == "chat_upsert" {
		if c, ok := data.(map[string]any)["chat"].(store.Chat); ok && c.Last != nil {
			r.seen = append(r.seen, *c.Last)
		}
	}
}

func (r *rows) statuses() (out []string) {
	for _, l := range r.seen {
		if l.Status != nil {
			out = append(out, *l.Status)
		}
	}
	return
}

func wantRow(t *testing.T, c *Client, chat, status string) *store.Last {
	t.Helper()
	got, err := c.chats.Get(chat)
	if err != nil || got.Last == nil || got.Last.Status == nil || *got.Last.Status != status {
		t.Fatalf("want row %s: %+v %v", status, got.Last, err)
	}
	return got.Last
}

type textSend func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)

func textArgs(jid types.JID) protocol.Conversation {
	id, text := retryClientID, "hola"
	return protocol.Conversation{ChatJID: jid.String(), ClientID: &id, Text: &text}
}

func TestTextRowFollowsSendFailureRetryAndDiscard(t *testing.T) {
	r := &rows{}
	c := clientWithFake(t, &fakeConnection{}, r.emit)
	jid := types.NewJID("123", types.DefaultUserServer)
	fail := true
	var send textSend = func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		if last := wantRow(t, c, jid.String(), "pending"); last.Preview != "hola" || !last.FromMe {
			t.Fatalf("row before send: %+v", last)
		}
		if fail {
			return whatsmeow.SendResponse{}, errors.New("cut")
		}
		return whatsmeow.SendResponse{}, nil
	}
	_, _ = c.sendTextOnce(context.Background(), jid, jid, textArgs(jid), send)
	wantRow(t, c, jid.String(), "failed")
	fail = false
	if _, err := c.sendTextOnce(context.Background(), jid, jid, textArgs(jid), send); err != nil {
		t.Fatal(err)
	}
	wantRow(t, c, jid.String(), "sent")
	want := []string{"pending", "failed", "pending", "sent"}
	got := r.statuses()
	if len(got) != len(want) {
		t.Fatalf("upserts %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("upserts %v", got)
		}
	}
}

func TestReceiptBeforeSendResponseIsNotOverwritten(t *testing.T) {
	r := &rows{}
	c := clientWithFake(t, &fakeConnection{}, r.emit)
	jid := types.NewJID("123", types.DefaultUserServer)
	var send textSend = func(_ context.Context, _ types.JID, _ *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		if _, err := c.chats.UpdateMessageStatus(jid.String(), extra[0].ID, "delivered"); err != nil {
			t.Fatal(err)
		}
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, textArgs(jid), send); err != nil {
		t.Fatal(err)
	}
	wantRow(t, c, jid.String(), "delivered")
}

func TestMediaAndVoiceRowsFollowStatus(t *testing.T) {
	for _, voice := range []bool{false, true} {
		c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
		jid := types.NewJID("123", types.DefaultUserServer)
		a, f := retryArgs(t, voice), &fakeNet{}
		f.failSend.Store(true)
		_, _ = c.sendMediaOnce(context.Background(), jid, a, f.net())
		wantRow(t, c, jid.String(), "failed")
		f.failSend.Store(false)
		if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
			t.Fatal(err)
		}
		wantRow(t, c, jid.String(), "sent")
	}
}

func TestOfflineVoiceRowShowsFailed(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	_, _ = c.sendMediaOnce(context.Background(), jid, retryArgs(t, true), nil)
	wantRow(t, c, jid.String(), "failed")
}

func TestCaptionIsRowPreview(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	a, f, caption := retryArgs(t, false), &fakeNet{}, "mi pie"
	a.Caption = &caption
	if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
		t.Fatal(err)
	}
	if last := wantRow(t, c, jid.String(), "sent"); last.Preview != caption || last.Kind != "document" {
		t.Fatalf("preview %+v", last)
	}
}

func TestStatusReplyRowAndRetry(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	id, text := retryClientID, "hola"
	a := protocol.F5Args{ClientID: &id, Text: &text}
	item := store.StatusItem{ID: "status-1", Kind: "text", Text: &text}
	fail := true
	var send textSend = func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		wantRow(t, c, jid.String(), "pending")
		if fail {
			return whatsmeow.SendResponse{}, errors.New("cut")
		}
		return whatsmeow.SendResponse{}, nil
	}
	call := func() error {
		_, err := c.replyStatusOnce(context.Background(), jid, jid, "Contacto", item, a, send)
		return err
	}
	if call() == nil {
		t.Fatal("want error")
	}
	wantRow(t, c, jid.String(), "failed")
	fail = false
	if err := call(); err != nil {
		t.Fatal(err)
	}
	wantRow(t, c, jid.String(), "sent")
}

func TestStartupRepairsStuckRows(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	pending, delivered := "pending", "delivered"
	put := func(chat, id string, message *string) {
		if message != nil {
			if err := c.chats.PutMessage(store.Message{ID: id, ChatJID: chat, FromMe: true, Kind: "image", Status: message}); err != nil {
				t.Fatal(err)
			}
		}
		row := "pending"
		if _, err := c.chats.Update(chat, func(v *store.Chat) {
			v.Last = &store.Last{ID: id, Preview: "Foto", Kind: "image", FromMe: true, Timestamp: 1, Status: &row}
		}); err != nil {
			t.Fatal(err)
		}
	}
	put("1@s.whatsapp.net", "A", &delivered)
	put("2@s.whatsapp.net", "B", &pending)
	put("3@s.whatsapp.net", "C", nil)
	if err := c.chats.RepairPending(); err != nil {
		t.Fatal(err)
	}
	wantRow(t, c, "1@s.whatsapp.net", "delivered")
	wantRow(t, c, "2@s.whatsapp.net", "failed")
	wantRow(t, c, "3@s.whatsapp.net", "failed")
	if m, err := c.chats.GetMessage("2@s.whatsapp.net", "B"); err != nil || *m.Status != "failed" {
		t.Fatalf("message not failed: %+v %v", m, err)
	}
}
