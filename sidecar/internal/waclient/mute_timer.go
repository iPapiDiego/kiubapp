package waclient

import (
	"sync"
	"time"

	"whatsapp-app/sidecar/internal/store"
)

// muteTimer es el único temporizador, fijado al próximo fin de silencio.
type muteTimer struct {
	mu      sync.Mutex
	timer   *time.Timer
	at      int64
	stopped bool
}

// scheduleMute adelanta el temporizador si at vence antes que el programado.
func (c *Client) scheduleMute(at int64) {
	m := &c.mutes
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.stopped || at <= 0 || (m.at != 0 && m.at <= at) {
		return
	}
	if m.timer != nil {
		m.timer.Stop()
	}
	m.at = at
	m.timer = time.AfterFunc(time.Until(time.Unix(at, 0)), c.refreshMutes)
}

// refreshMutes publica los silencios vencidos y recalcula el siguiente desde la base.
// Se llama al arrancar, al reconectar (tras suspender el equipo) y al vencer el temporizador.
func (c *Client) refreshMutes() {
	_, finish, ok := c.startOperation()
	if !ok || c.chats == nil {
		if ok {
			finish()
		}
		return
	}
	defer finish()
	c.resetMuteTimer(false)
	now := time.Now()
	expired, err := c.chats.ExpiredMutes(now)
	if err != nil {
		return
	}
	for _, jid := range expired {
		// Leer ya aplica el vencimiento; Update lo deja guardado.
		if chat, err := c.chats.Update(jid, func(*store.Chat) {}); err == nil {
			c.emit("chat_upsert", map[string]any{"chat": chat})
		}
	}
	if next, err := c.chats.NextMuteExpiry(now); err == nil {
		c.scheduleMute(next)
	}
}

func (c *Client) resetMuteTimer(stop bool) {
	m := &c.mutes
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.timer != nil {
		m.timer.Stop()
	}
	m.timer, m.at = nil, 0
	m.stopped = m.stopped || stop
}

// noteMute programa el vencimiento de un chat recién publicado.
func (c *Client) noteMute(data any) {
	fields, ok := data.(map[string]any)
	if !ok {
		return
	}
	if chat, ok := fields["chat"].(store.Chat); ok && chat.Muted {
		c.scheduleMute(chat.MutedUntil)
	}
}
