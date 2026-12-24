package sync

import (
	"testing"

	"whatsapp-app/sidecar/internal/store"
)

func TestRefreshPreviewNameUsesTheLatestSender(t *testing.T) {
	e, _ := groupTypingEngine(t)
	chat := store.Chat{JID: typingGroup.String(), Kind: "group", Last: &store.Last{Timestamp: 5, SenderName: "Contacto sin nombre"}}
	latest := func(string) (store.Message, bool) {
		return store.Message{ChatJID: typingGroup.String(), SenderJID: luis.String(), SenderName: "Contacto sin nombre", Timestamp: 5, Kind: "text"}, true
	}
	got := e.RefreshPreviewName(chat, latest)
	if got.Last.SenderName != "Luis" {
		t.Fatalf("sender = %q, want Luis", got.Last.SenderName)
	}
	if chat.Last.SenderName != "Contacto sin nombre" {
		t.Fatal("the stored preview must not change")
	}
	stale := func(string) (store.Message, bool) {
		return store.Message{ChatJID: typingGroup.String(), SenderJID: luis.String(), Timestamp: 4}, true
	}
	if e.RefreshPreviewName(chat, stale).Last.SenderName != "Contacto sin nombre" {
		t.Fatal("an older message must not rename the preview")
	}
}
