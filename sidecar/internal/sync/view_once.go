package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"whatsapp-app/sidecar/internal/store"
)

// WhatsApp no envía a los dispositivos vinculados el contenido de «ver una vez»:
// solo avisa de que existe. Aquí se guarda un marcador sin pedirlo al teléfono.
var viewOnceMarker = classifiedMessage{Kind: "unsupported", ViewOnce: true, Preview: store.ViewOncePreview}

// classifyIncoming clasifica un entrante; sin contenido solo llega el marcador.
func classifyIncoming(v *events.Message) (classifiedMessage, bool) {
	if v.Message == nil && v.IsViewOnce {
		return viewOnceMarker, true
	}
	return classifyMessage(v.Message), false
}

// viewOnceUnavailable trata el aviso como un mensaje entrante sin contenido.
func (e *Engine) viewOnceUnavailable(v *events.UndecryptableMessage) {
	info := v.Info
	if !v.IsUnavailable || v.UnavailableType != events.UnavailableTypeViewOnce ||
		info.ID == "" || info.Chat == types.StatusBroadcastJID {
		return
	}
	chat := info.Chat
	if chat.IsBroadcastList() && info.IsIncomingBroadcast() && !info.Sender.IsEmpty() {
		chat = info.Sender
	}
	jid := e.Canonical(chat)
	// Una repetición, o el mensaje real ya guardado, mandan sobre el marcador.
	if _, err := e.Store.GetMessage(jid.String(), info.ID); err == nil || e.Store.DeletedForMe(jid.String(), info.ID) {
		return
	}
	e.message(&events.Message{Info: info, IsViewOnce: true})
}

// putViewOnceMarker guarda y anuncia el marcador; `original` es el chat sin traducir.
func (e *Engine) putViewOnceMarker(info types.MessageInfo, original string) {
	out := e.mapMessageClassified(info, nil, viewOnceMarker, original)
	out.ViewOnce = true
	if info.IsFromMe {
		out.Status = status("sent")
	}
	if e.Store.PutMessage(out) != nil {
		return
	}
	e.emitMessage(out, true, map[string]any{"mentions_me": false, "replies_me": false, "chat_avatar": avatarKey(out.ChatJID), "sender_avatar": avatarKey(out.SenderJID)})
}

func (e *Engine) isViewOnceMarker(chat, id string) bool {
	m, err := e.Store.GetMessage(chat, id)
	return err == nil && m.Kind == viewOnceMarker.Kind && m.ViewOnce && m.Media == nil && m.Text == nil && m.Caption == nil
}

// replaceViewOnceMarker guarda el mensaje real sin volver a avisar ni contar.
func (e *Engine) replaceViewOnceMarker(v *events.Message, rawChat string) {
	jid, id := v.Info.Chat, v.Info.ID
	e.persistMessageOriginal(v.Info, v.Message, rawChat, v.IsViewOnce)
	stored, err := e.Store.GetMessage(jid.String(), id)
	if err != nil {
		return
	}
	e.update(jid, func(c *store.Chat) {
		if c.Last == nil || c.Last.ID != id {
			return
		}
		if !stored.ViewOnce && !v.IsViewOnce {
			c.Last.Preview = store.PreviewMessage(stored)
		}
		store.ApplyLastMetadata(c.Last, stored, jid.Server == types.GroupServer)
	})
}
