package sync

import "go.mau.fi/whatsmeow/types/events"

// clearChatMark usa el último mensaje del rango si viene en segundos y no es futuro.
func clearChatMark(v *events.ClearChat) int64 {
	event := v.Timestamp.Unix()
	if v.Action != nil {
		if messageRange := v.Action.GetMessageRange(); messageRange != nil {
			if last := messageRange.GetLastMessageTimestamp(); last > 0 && last <= event {
				return last
			}
		}
	}
	return event
}

func (e *Engine) clearChat(v *events.ClearChat) {
	jid := e.Canonical(v.JID)
	if jid.IsEmpty() {
		return
	}
	before := clearChatMark(v)
	chat, ids, err := e.Store.ClearChat(jid.String(), before)
	if err != nil {
		return
	}
	if e.Removed != nil {
		for _, id := range ids {
			e.Removed(jid.String(), id)
		}
	}
	if chat.JID != "" {
		e.Emit("chat_upsert", map[string]any{"chat": chat})
	}
	e.Emit("chat_cleared", map[string]any{"chat_jid": jid.String(), "before": before})
}
