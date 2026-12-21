package waclient

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

func TestReconcileChannelEmitsOnlyWithLastMessage(t *testing.T) {
	var emitted []string
	c, err := Open(t.TempDir(), func(name string, _ any) { emitted = append(emitted, name) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	channel := types.NewJID("123456", types.NewsletterServer)
	c.reconcile(channel, "Novedades", types.LocalChatSettings{})
	if len(emitted) != 0 {
		t.Fatalf("channel without messages must not emit chat_upsert: %v", emitted)
	}
	if _, err = c.chats.Update(channel.String(), func(chat *store.Chat) {
		chat.Last = &store.Last{Preview: "hola", Timestamp: 1, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
	c.reconcile(channel, "Novedades", types.LocalChatSettings{})
	if len(emitted) == 0 || emitted[len(emitted)-1] != "chat_upsert" {
		t.Fatalf("channel with last message must emit chat_upsert: %v", emitted)
	}
}
