package waclient

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

func TestReconcileChannelKeepsKindAndRealName(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	channel := types.NewJID("123456", types.NewsletterServer)
	c.reconcile(channel, "Novedades", types.LocalChatSettings{})
	chat, err := c.chats.Get(channel.String())
	if err != nil || chat.Name != "Novedades" || chat.Kind != "channel" {
		t.Fatalf("channel reconcile = %+v, %v", chat, err)
	}
	legacy := types.NewJID("654321", types.NewsletterServer)
	if _, err = c.chats.Update(legacy.String(), func(chat *store.Chat) {
		chat.Name = "Contacto sin nombre"
		chat.Last = &store.Last{Preview: "hola", Timestamp: 1, ID: "m"}
	}); err != nil {
		t.Fatal(err)
	}
	c.reconcile(legacy, "", types.LocalChatSettings{})
	chat, err = c.chats.Get(legacy.String())
	if err != nil || chat.Name != "Canal sin nombre" || chat.Kind != "channel" {
		t.Fatalf("legacy channel reconcile = %+v, %v", chat, err)
	}
}
