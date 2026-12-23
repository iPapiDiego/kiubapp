package waclient

import "whatsapp-app/sidecar/internal/store"

// emitRow publica una fila cambiada por store.SyncLast o store.AdoptLast.
func (c *Client) emitRow(chat store.Chat) {
	c.emit("chat_upsert", map[string]any{"chat": chat})
}
