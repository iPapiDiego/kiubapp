package waclient

import (
	"context"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestStage2MarcarNoLeidoVuelveACeroAlAbrirChat(t *testing.T) {
	d := &receiptDouble{}
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = d
	jid := types.NewJID("123", types.DefaultUserServer)
	putReadMessage(t, c.chats, jid, "m1", jid.String(), 100, false)
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if _, changed, err := c.chats.AdvanceReadIDs(jid.String(), []string{"m1"}); err != nil || !changed {
		t.Fatalf("marca inicial: %v %v", changed, err)
	}
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) { chat.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	chat, err := c.chats.Get(jid.String())
	if err != nil || chat.Unread != 0 {
		t.Fatalf("unread tras marcar leído = %d, %v", chat.Unread, err)
	}
}

func TestStage2RechazaAvisosYEspera(t *testing.T) {
	d := &receiptDouble{}
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = d
	jid := types.NewJID("123", types.DefaultUserServer)
	text := "Ana añadió a Luis"
	for _, kind := range []string{"system", "waiting"} {
		id := kind + "-1"
		m := store.Message{ID: id, ChatJID: jid.String(), Kind: kind, Reactions: []store.Reaction{}}
		if kind == "system" {
			m.Text = &text
		}
		if err := c.chats.PutMessage(m); err != nil {
			t.Fatal(err)
		}
		if _, err := c.action(context.Background(), "edit_message", protocol.ActionArgs{ChatJID: jid.String(), MessageID: id}, nil); !errors.Is(err, errNotAllowed) {
			t.Fatalf("editar %s: %v", kind, err)
		}
		if _, err := c.action(context.Background(), "delete_message", protocol.ActionArgs{ChatJID: jid.String(), MessageID: id, Scope: "everyone"}, nil); !errors.Is(err, errNotAllowed) {
			t.Fatalf("borrar para todos %s: %v", kind, err)
		}
		seconds := 0
		if _, err := c.action(context.Background(), "pin_message", protocol.ActionArgs{ChatJID: jid.String(), MessageID: id, DurationS: &seconds}, nil); !errors.Is(err, errNotAllowed) {
			t.Fatalf("fijar %s: %v", kind, err)
		}
		emoji := "👍"
		if _, err := c.Conversation("react", protocol.Conversation{ChatJID: jid.String(), MessageID: &id, Emoji: &emoji}); !errors.Is(err, errNotAllowed) {
			t.Fatalf("reaccionar a %s: %v", kind, err)
		}
		starred := true
		if _, err := c.Media("star", protocol.MediaArgs{ChatJID: protoString(jid.String()), MessageID: &id, Starred: &starred}); !errors.Is(err, errNotAllowed) {
			t.Fatalf("destacar %s: %v", kind, err)
		}
		if forwardable(m) {
			t.Fatalf("reenviar %s permitido", kind)
		}
		if _, err := c.action(context.Background(), "delete_message", protocol.ActionArgs{ChatJID: jid.String(), MessageID: id, Scope: "me"}, nil); kind == "waiting" && err != nil {
			t.Fatalf("borrar para mí la espera: %v", err)
		} else if kind == "system" && !errors.Is(err, errNotAllowed) {
			t.Fatalf("borrar para mí el aviso: %v", err)
		}
	}
}

func protoString(s string) *string { return &s }
