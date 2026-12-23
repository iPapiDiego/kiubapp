package waclient

import (
	"sync/atomic"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/store"
)

func TestUnreadCoalescesManyEvents(t *testing.T) {
	var events atomic.Int32
	var lastCount atomic.Int64
	c, err := Open(t.TempDir(), func(event string, data any) {
		if event != "unread" {
			return
		}
		payload, _ := data.(map[string]any)
		if count, ok := payload["count"].(int); ok {
			lastCount.Store(int64(count))
			events.Add(1)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err = c.chats.Update("1@s.whatsapp.net", func(chat *store.Chat) {
		chat.Unread = 7
	}); err != nil {
		t.Fatal(err)
	}
	if _, err = c.chats.Update("2@s.whatsapp.net", func(chat *store.Chat) {
		chat.Unread = 5
		chat.Muted = true
	}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5000; i++ {
		c.emit("chat_upsert", map[string]any{})
	}
	waitFor(t, func() bool { return lastCount.Load() == 7 })
	if recalcs := c.unreadRecalcs.Load(); recalcs < 1 || recalcs > 2 {
		t.Fatalf("recálculos inesperados: %d", recalcs)
	}
	if got := events.Load(); got < 1 || got > 2 {
		t.Fatalf("eventos unread inesperados: %d", got)
	}
	time.Sleep(2 * unreadInterval)
	if recalcs := c.unreadRecalcs.Load(); recalcs > 2 {
		t.Fatalf("recálculos extra tras agrupar: %d", recalcs)
	}
	if lastCount.Load() != 7 {
		t.Fatalf("total final inesperado: %d", lastCount.Load())
	}
}

func TestUnreadLoopStopsOnCloseAndLogout(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	c.client = &fakeConnection{}
	if _, err = c.chats.Update("1@s.whatsapp.net", func(chat *store.Chat) {
		chat.Unread = 3
	}); err != nil {
		t.Fatal(err)
	}
	c.emit("chat_upsert", map[string]any{})
	c.Close()
	select {
	case <-c.unreadLoopEnd:
	default:
		t.Fatal("el bucle de no leídos sigue activo tras cerrar")
	}
}
