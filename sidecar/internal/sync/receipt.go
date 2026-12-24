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
	e.recordReceipts(jid, v)
	state := e.receiptState(jid, v.Type)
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
		for _, id := range v.MessageIDs {
			e.Store.SyncLast(jid.String(), id, state, e.emitRow)
		}
	}
	if v.Type == types.ReceiptTypeReadSelf {
		e.readSelf(jid, v.MessageIDs)
	}
}

// receiptState traduce el recibo al estado del mensaje. En el chat contigo mismo
// los recibos de tus otros dispositivos cuentan como entregado y leído.
func (e *Engine) receiptState(chat types.JID, kind types.ReceiptType) string {
	switch kind {
	case types.ReceiptTypeDelivered:
		return "delivered"
	case types.ReceiptTypeRead, types.ReceiptTypePlayed:
		return "read"
	}
	if e.OwnJID == nil || e.OwnJID().IsEmpty() || e.Canonical(e.OwnJID()) != chat {
		return ""
	}
	switch kind {
	case types.ReceiptTypeSender:
		return "delivered"
	case types.ReceiptTypeReadSelf:
		return "read"
	}
	return ""
}

// readSelf pone a cero el contador si otro dispositivo leyó el último entrante.
func (e *Engine) readSelf(jid types.JID, ids []types.MessageID) {
	current, err := e.Store.Get(jid.String())
	if err != nil || current.Last == nil || current.Last.FromMe {
		return
	}
	for _, id := range ids {
		if id == current.Last.ID {
			e.update(jid, func(c *store.Chat) {
				c.Unread = 0
				c.LocalActivity = time.Now().Unix()
			})
			return
		}
	}
}

func (e *Engine) emitRow(c store.Chat) {
	e.Emit("chat_upsert", map[string]any{"chat": c})
}
