package sync

import (
	"time"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) updateLiveChat(info types.MessageInfo, classified classifiedMessage, out store.Message, viewOnce, fresh, replacement bool) {
	senderName := e.senderName(info)
	jid := info.Chat
	chat, err := e.Store.UpdateIncomingState(jid.String(), out, fresh, replacement, func(c *store.Chat) {
		c.LocalActivity = time.Now().Unix()
		fallback := e.FallbackName(jid)
		var resolved string
		if e.Name != nil {
			resolved = e.Name(jid)
		}
		if !info.IsGroup && jid.Server != types.NewsletterServer {
			resolved = store.FirstValidName(resolved, info.PushName)
		}
		current := store.FirstValidName(c.Name)
		if resolved != "" && store.CleanName(resolved) != "" &&
			(current == "" || current == fallback || store.IsFallbackName(current) || c.Name == c.JID) {
			c.Name = store.CleanName(resolved)
		}
		if c.Last == nil || info.Timestamp.Unix() >= c.Last.Timestamp {
			if c.Last != nil && c.Last.ID == info.ID && !replacement {
				return
			}
			previewText := classified.Preview
			if out.Edited {
				previewText = store.PreviewMessage(out)
			}
			if viewOnce {
				previewText = "Visualización única"
			}
			last := &store.Last{Preview: previewText, FromMe: info.IsFromMe, Timestamp: info.Timestamp.Unix(), ID: info.ID}
			store.ApplyLastMetadata(last, store.Message{
				ChatJID: jid.String(), SenderJID: info.Sender.ToNonAD().String(),
				SenderName: senderName, FromMe: info.IsFromMe,
				Timestamp: info.Timestamp.Unix(), Kind: out.Kind, Media: out.Media,
			}, jid.Server == types.GroupServer)
			if last.FromMe {
				last.Status = status("sent")
			}
			c.Last = last
		}
	})
	if err == nil {
		e.Emit("chat_upsert", map[string]any{"chat": chat})
	}
}
