package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) waiting(v *events.UndecryptableMessage) {
	info := v.Info
	if info.ID == "" || v.DecryptFailMode == events.DecryptFailHide || v.UnavailableType == events.UnavailableTypeSenderDrop || info.Chat == types.StatusBroadcastJID || info.Chat.Server == types.NewsletterServer || info.Chat.Server == types.BroadcastServer {
		return
	}
	raw := info.Chat.ToNonAD().String()
	info.Chat = e.Canonical(info.Chat)
	chat := info.Chat.String()
	if _, err := e.Store.GetMessage(chat, info.ID); err == nil || e.Store.DeletedForMe(chat, info.ID) {
		return
	}
	marker := classifiedMessage{Kind: "waiting", Preview: "Esperando el mensaje"}
	out := e.mapMessageClassified(info, nil, marker, raw)
	out.Kind = "waiting"
	out.Text = nil
	out.Caption = nil
	out.Media = nil
	out.Link = nil
	result, err := e.Store.PutHistoryBatch([]store.HistoryItem{{Message: out}})
	if err != nil {
		return
	}
	out, ok := result.Latest[chat]
	if !ok {
		return
	}
	e.updateLiveChat(info, marker, out, false, true, false)
	e.emitMessage(out, false)
}

func (e *Engine) removeWaiting(jid types.JID, id string) {
	chat, removed, err := e.Store.RemoveWaiting(jid.String(), id)
	if err != nil || !removed {
		return
	}
	e.Emit("chat_upsert", map[string]any{"chat": chat})
	e.Emit("message_deleted", map[string]any{"chat_jid": jid.String(), "id": id, "removed": true})
}

func (e *Engine) removeDeletedWaiting(jid types.JID, id string) {
	chat, removed, err := e.Store.ResolveDeletedWaiting(jid.String(), id)
	if err != nil || !removed {
		return
	}
	e.Emit("chat_upsert", map[string]any{"chat": chat})
	e.Emit("message_deleted", map[string]any{"chat_jid": jid.String(), "id": id, "removed": true})
}

func (e *Engine) resolveHistoryWaiting(m store.Message) {
	jid, err := types.ParseJID(m.ChatJID)
	if err != nil {
		return
	}
	if m.Kind == "deleted" {
		e.removeDeletedWaiting(jid, m.ID)
		return
	}
	countPending := m.Kind != "deleted" && !m.FromMe && e.Store.HasPendingReceipt(jid.String(), m.ID)
	e.update(jid, func(c *store.Chat) {
		if countPending {
			c.Unread++
		}
		if c.Last == nil || c.Last.ID != m.ID {
			return
		}
		c.Last.Preview = store.PreviewMessage(m)
		store.ApplyLastMetadata(c.Last, m, jid.Server == types.GroupServer)
	})
	e.emitMessage(m, false)
}
