package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// historyEdited recupera el contenido y la identidad del mensaje editado.
func (e *Engine) historyEdited(info types.MessageInfo, msg *waE2E.Message, originalChat string) (store.Message, bool) {
	wrapper := msg.GetEditedMessage()
	if wrapper == nil || wrapper.GetMessage() == nil {
		return store.Message{}, false
	}
	inner := wrapper.GetMessage()
	if protocol := inner.GetProtocolMessage(); protocol != nil {
		if protocol.GetType() != waE2E.ProtocolMessage_MESSAGE_EDIT || protocol.GetKey().GetID() == "" {
			return store.Message{}, false
		}
		info.ID = protocol.GetKey().GetID()
		inner = protocol.GetEditedMessage()
	}
	classified := classifyMessage(inner)
	if info.ID == "" || classified.Ignored || classified.Core == nil {
		return store.Message{}, false
	}
	updated := e.mapMessageClassified(info, inner, classified, originalChat)
	if old, err := e.Store.GetMessage(info.Chat.String(), info.ID); err == nil {
		if !e.senderMatchesAuthor(info, old) || old.Kind == "deleted" {
			return store.Message{}, false
		}
		old.Text, old.Caption, old.Kind = updated.Text, updated.Caption, updated.Kind
		old.Link, old.Mentions = updated.Link, updated.Mentions
		updated = old
	}
	updated.Edited = true
	return updated, true
}

// historyEditedCore devuelve el descriptor original de un historial editado.
func historyEditedCore(msg *waE2E.Message) *waE2E.Message {
	inner := msg.GetEditedMessage().GetMessage()
	if protocol := inner.GetProtocolMessage(); protocol != nil {
		inner = protocol.GetEditedMessage()
	}
	return classifyMessage(inner).Core
}

func historyEditTime(msg *waE2E.Message, fallback int64) int64 {
	if protocol := msg.GetEditedMessage().GetMessage().GetProtocolMessage(); protocol != nil && protocol.GetTimestampMS() > 0 {
		return protocol.GetTimestampMS()
	}
	return fallback
}
