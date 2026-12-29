package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
)

// handleSecretEdit trata los controles cifrados sin crear una fila visible.
func (e *Engine) handleSecretEdit(v *events.Message) bool {
	secret := v.Message.GetSecretEncryptedMessage()
	if secret == nil {
		return false
	}
	key := secret.GetTargetMessageKey()
	if secret.GetSecretEncType() != waE2E.SecretEncryptedMessage_MESSAGE_EDIT || key == nil || key.GetID() == "" || e.DecryptEdit == nil {
		return true
	}
	plain, err := e.DecryptEdit(v)
	if err != nil || plain == nil {
		return true
	}
	var editTime *int64
	if protocol := plain.GetProtocolMessage(); protocol != nil {
		if protocol.GetType() != waE2E.ProtocolMessage_MESSAGE_EDIT || protocol.GetKey().GetID() != key.GetID() {
			return true
		}
		if protocol.GetTimestampMS() > 0 {
			ts := protocol.GetTimestampMS()
			editTime = &ts
		}
		plain = protocol.GetEditedMessage()
	}
	if plain == nil || classifyMessage(plain).Ignored {
		return true
	}
	info := v.Info
	info.Chat = e.Canonical(info.Chat)
	edited := &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: key, EditedMessage: plain, TimestampMS: editTime,
	}}
	e.persistMessageOriginal(info, edited, v.Info.Chat.ToNonAD().String(), false)
	return true
}
