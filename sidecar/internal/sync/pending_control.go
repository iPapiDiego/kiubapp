package sync

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) controlNow() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}

func (e *Engine) matchesPending(c store.PendingControl, m store.Message) bool {
	sender, _ := types.ParseJID(c.Actor)
	alt, _ := types.ParseJID(c.ActorAlt)
	return e.senderMatchesAuthor(types.MessageInfo{MessageSource: types.MessageSource{Sender: sender, SenderAlt: alt, IsFromMe: c.FromMe}}, m)
}

func (e *Engine) incomingOptions() *store.IncomingOptions {
	return &store.IncomingOptions{Now: e.controlNow(), Match: e.matchesPending}
}

func (e *Engine) saveControl(c store.PendingControl, info types.MessageInfo, body *waE2E.Message) bool {
	old, oldErr := e.Store.GetMessage(c.Chat, c.ID)
	pinned, _ := e.Store.Pinned(c.Chat, time.Now())
	updated, changed, err := e.Store.SaveControl(c, e.matchesPending)
	if err != nil {
		return false
	}
	if !changed {
		return true
	}
	if updated.Kind == "deleted" {
		if e.Removed != nil {
			e.Removed(c.Chat, c.ID)
		}
		if pinned != nil && pinned.ID == c.ID {
			e.Emit("chat_pinned", chatPinnedEvent(c.Chat, nil))
		}
		e.updateLastPreview(info.Chat, c.ID, "Mensaje eliminado")
		e.Emit("message_deleted", map[string]any{"chat_jid": c.Chat, "id": c.ID})
		return true
	}
	if body != nil {
		if !e.syncLinkThumb(updated, oldErr == nil && hasLinkThumb(old), classifyMessage(body).Core) {
			return false
		}
	}
	e.updateLastPreview(info.Chat, c.ID, store.PreviewMessage(updated))
	e.emitMessage(updated, false)
	return true
}

// receiveControl comprueba los permisos al recibir el borrado.
func (e *Engine) receiveControl(info types.MessageInfo, p *waE2E.ProtocolMessage) bool {
	id := p.GetKey().GetID()
	if id == "" {
		return true
	}
	c := store.PendingControl{Chat: info.Chat.String(), ID: id, Actor: info.Sender.ToNonAD().String(), ActorAlt: info.SenderAlt.ToNonAD().String(), FromMe: info.IsFromMe, EventTime: info.Timestamp.UnixMilli(), ReceivedAt: e.controlNow().Unix()}
	switch p.GetType() {
	case waE2E.ProtocolMessage_MESSAGE_EDIT:
		if p.GetEditedMessage() == nil {
			return true
		}
		classified := classifyMessage(p.GetEditedMessage())
		if classified.Ignored || classified.Core == nil {
			return true
		}
		if old, err := e.Store.GetMessage(c.Chat, id); err == nil && old.Kind == "system" {
			return true
		}
		c.Kind = "edit"
		c.Content = e.mapMessage(info, p.GetEditedMessage())
		if hasLinkThumb(c.Content) {
			c.Source = linkThumbBytes(classified.Core)
		}
		if ts := p.GetTimestampMS(); ts > 0 {
			c.EventTime = ts
		}
		return e.saveControl(c, info, p.GetEditedMessage())
	case waE2E.ProtocolMessage_REVOKE:
		c.Kind = "revoke"
		old, err := e.Store.GetMessage(c.Chat, id)
		if err == nil && old.Kind == "system" {
			return true
		}
		missing := err != nil || old.Kind == "waiting"
		if err == nil && e.senderMatchesAuthor(info, old) {
			return e.saveControl(c, info, nil)
		}
		if info.Chat.Server != types.GroupServer || e.VerifyGroupAdmin == nil {
			return e.saveControl(c, info, nil)
		}
		c.SessionEpoch, c.ChatEpoch, err = e.Store.ControlEpoch(c.Chat)
		if err != nil {
			return false
		}
		c.EnforceEpoch = true
		if missing {
			if !e.saveControl(c, info, nil) {
				return false
			}
			done := e.beginVerification(c.Chat, c.ID, func(allowed bool) {
				if allowed {
					c.Admin = true
					e.saveControl(c, info, nil)
				}
			})
			e.VerifyGroupAdmin(info, done)
			return true
		}
		c.ExistingOnly = true
		c.ExpectedTime = old.Timestamp
		e.VerifyGroupAdmin(info, func(allowed bool) {
			if allowed {
				c.Admin = true
				e.saveControl(c, info, nil)
			}
		})
	}
	return true
}
