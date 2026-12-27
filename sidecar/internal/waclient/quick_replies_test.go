package waclient

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/store"
)

func savedQuickReply(t *testing.T, data any) store.QuickReply {
	t.Helper()
	envelope, ok := data.(map[string]any)
	if !ok {
		t.Fatalf("respuesta inesperada: %T", data)
	}
	item, ok := envelope["item"].(store.QuickReply)
	if !ok {
		t.Fatalf("frase ausente: %#v", envelope)
	}
	return item
}

func listedQuickReplies(t *testing.T, data any) []store.QuickReply {
	t.Helper()
	envelope, ok := data.(map[string]any)
	if !ok {
		t.Fatalf("respuesta inesperada: %T", data)
	}
	items, ok := envelope["items"].([]store.QuickReply)
	if !ok {
		t.Fatalf("lista ausente: %#v", envelope)
	}
	return items
}

func TestQuickRepliesThroughClientAndLogout(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	const secret = "MARCA-FRASES-2026-secreta"
	firstData, err := c.QuickReply("quick_reply_save", store.QuickReplyInput{Shortcut: "precio", Text: secret}, nil)
	if err != nil {
		t.Fatal(err)
	}
	first := savedQuickReply(t, firstData)
	secondData, err := c.QuickReply("quick_reply_save", store.QuickReplyInput{Shortcut: "horario", Text: "Lunes a viernes"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	second := savedQuickReply(t, secondData)
	listData, err := c.QuickReply("quick_replies_list", store.QuickReplyInput{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	items := listedQuickReplies(t, listData)
	if len(items) != 2 || items[0].ID != first.ID || items[1].ID != second.ID {
		t.Fatalf("lista = %#v", items)
	}
	if _, err = c.QuickReply("quick_reply_order", store.QuickReplyInput{}, []string{second.ID, first.ID}); err != nil {
		t.Fatal(err)
	}
	listData, err = c.QuickReply("quick_replies_list", store.QuickReplyInput{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	items = listedQuickReplies(t, listData)
	if items[0].ID != second.ID || items[1].ID != first.ID {
		t.Fatalf("orden = %#v", items)
	}
	if _, err = c.QuickReply("quick_reply_delete", store.QuickReplyInput{ID: second.ID}, nil); err != nil {
		t.Fatal(err)
	}
	if err = c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	listData, err = c.QuickReply("quick_replies_list", store.QuickReplyInput{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if items = listedQuickReplies(t, listData); len(items) != 0 {
		t.Fatalf("tras cerrar sesión quedan frases: %#v", items)
	}
	for _, name := range []string{"chats.db", "chats.db-wal"} {
		data, readErr := os.ReadFile(filepath.Join(dir, name))
		if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
			t.Fatal(readErr)
		}
		if bytes.Contains(data, []byte(secret)) {
			t.Fatalf("%s conserva el texto tras cerrar sesión", name)
		}
	}
}
