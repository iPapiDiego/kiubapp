package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) receipt(v *events.Receipt) {
	if e.Diagnostic != nil && (v.IsFromMe || v.Type == types.ReceiptTypeReadSelf || v.Type == types.ReceiptTypePlayedSelf || v.Type == types.ReceiptTypeSender) {
		defer e.diagnosticReceipt(v)()
	}
	ownRead := v.Type == types.ReceiptTypeReadSelf || (v.Type == types.ReceiptTypeRead && v.IsFromMe)
	if v.Chat == types.StatusBroadcastJID {
		// Los estados no se guardan como chats.
		if ownRead {
			sender := v.Sender
			if v.IsFromMe && !v.MessageSender.IsEmpty() {
				sender = v.MessageSender
			}
			for _, id := range v.MessageIDs {
				_ = e.Store.MarkStatusSeen(e.Canonical(sender).String(), id)
			}
			e.Emit("status_update", map[string]any{})
		}
		return
	}
	jid := e.Canonical(v.Chat)
	e.recordReceipts(jid, v)
	state := e.receiptState(jid, v.Type)
	if ownRead && (e.OwnJID == nil || e.OwnJID().IsEmpty() || e.Canonical(e.OwnJID()) != jid) {
		state = ""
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
		for _, id := range v.MessageIDs {
			e.Store.SyncLast(jid.String(), id, state, e.emitRow)
		}
	}
	if ownRead {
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
	values := make([]string, 0, len(ids))
	for _, id := range ids {
		values = append(values, string(id))
	}
	_ = e.Store.RememberEarlyReads(jid.String(), values)
	if chat, changed, err := e.Store.AdvanceReadIDs(jid.String(), values); err == nil && changed {
		e.Emit("chat_upsert", map[string]any{"chat": chat})
	}
}

func (e *Engine) emitRow(c store.Chat) {
	e.Emit("chat_upsert", map[string]any{"chat": c})
}
