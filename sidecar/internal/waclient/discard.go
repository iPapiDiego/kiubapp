package waclient

import (
	"strings"
	"whatsapp-app/sidecar/internal/store"
)

// discardFailed borra un envío fallido propio y rehace la vista previa del chat
// si apuntaba a él. No necesita conexión.
func (c *Client) discardFailed(chat, clientID string) (any, error) {
	id, removed, err := c.chats.DeleteFailed(chat, clientID)
	if err != nil {
		return nil, err
	}
	if current, e := c.chats.Get(chat); removed && e == nil && current.Last != nil && current.Last.ID == id {
		page, err := c.chats.ListMessages(chat, 1, nil)
		if err != nil {
			return nil, err
		}
		updated, err := c.chats.Update(chat, func(value *store.Chat) {
			if value.Last == nil || value.Last.ID != id {
				return
			}
			value.Last = nil
			if len(page.Messages) > 0 {
				m := page.Messages[len(page.Messages)-1]
				value.Last = &store.Last{ID: m.ID, Preview: store.PreviewMessage(m), FromMe: m.FromMe, Timestamp: m.Timestamp, Status: m.Status}
				store.ApplyLastMetadata(value.Last, m, strings.HasSuffix(chat, "@g.us"))
			}
		})
		if err != nil {
			return nil, err
		}
		c.emit("chat_upsert", map[string]any{"chat": updated})
	}
	return map[string]any{"removed": removed}, nil
}
