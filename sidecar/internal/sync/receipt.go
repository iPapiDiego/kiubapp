package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) receipt(v *events.Receipt) {
	if v.Chat == types.StatusBroadcastJID {
		// Los estados no se guardan como chats.
		if v.Type == types.ReceiptTypeReadSelf {
			for _, id := range v.MessageIDs {
				_ = e.Store.MarkStatusSeen(e.Canonical(v.Sender).String(), id)
			}
			e.Emit("status_update", map[string]any{})
		}
		return
	}
	jid := e.Canonical(v.Chat)
	state := ""
	switch v.Type {
	case types.ReceiptTypeDelivered:
		state = "delivered"
	case types.ReceiptTypeRead, types.ReceiptTypePlayed:
		state = "read"
	}
	if state != "" {
		ids := []string{}
		for _, id := range v.MessageIDs {
			if m, err := e.Store.UpdateMessageStatus(jid.String(), id, state); err == nil && m.FromMe && m.Status != nil && *m.Status == state {
				ids = append(ids, id)
			}
		}
		if len(ids) > 0 {
			e.Emit("message_status", map[string]any{"chat_jid": jid.String(), "ids": ids, "status": state})
		}
	}
	e.update(jid, func(c *store.Chat) {
		if c.Last == nil {
			return
		}
		for _, id := range v.MessageIDs {
			if id != c.Last.ID {
				continue
			}
			if c.Last.FromMe {
				switch v.Type {
				case types.ReceiptTypeDelivered:
					if c.Last.Status == nil || *c.Last.Status != "read" {
						c.Last.Status = status("delivered")
					}
				case types.ReceiptTypeRead, types.ReceiptTypePlayed:
					c.Last.Status = status("read")
				}
			} else if v.Type == types.ReceiptTypeReadSelf {
				c.Unread = 0
				c.LocalActivity = time.Now().Unix()
			}
		}
	})
}
