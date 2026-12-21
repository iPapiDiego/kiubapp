package waclient

import (
	"sync"
	"testing"

	"whatsapp-app/sidecar/internal/store"
)

func TestUnreadEventCountsOnlyActiveChats(t *testing.T) {
	var mu sync.Mutex
	var unread []int
	c, err := Open(t.TempDir(), func(event string, data any) {
		if event != "unread" {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		payload, _ := data.(map[string]any)
		if count, ok := payload["count"].(int); ok {
			unread = append(unread, count)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err = c.chats.Update("1@s.whatsapp.net", func(chat *store.Chat) { chat.Unread = 2 }); err != nil {
		t.Fatal(err)
	}
	c.emit("chat_upsert", map[string]any{})
	if _, err = c.chats.Update("2@s.whatsapp.net", func(chat *store.Chat) {
		chat.Unread = 4
		chat.Muted = true
	}); err != nil {
		t.Fatal(err)
	}
	c.emit("chat_upsert", map[string]any{})
	if _, err = c.chats.Update("3@s.whatsapp.net", func(chat *store.Chat) {
		chat.Unread = 3
		chat.Archived = true
	}); err != nil {
		t.Fatal(err)
	}
	c.emit("chat_upsert", map[string]any{})
	c.emit("chat_upsert", map[string]any{})
	waitFor(t, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(unread) == 1
	})
	mu.Lock()
	defer mu.Unlock()
	if len(unread) != 1 || unread[0] != 2 {
		t.Fatalf("eventos unread inesperados: %v", unread)
	}
}
