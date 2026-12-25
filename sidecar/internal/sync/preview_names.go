package sync

import "whatsapp-app/sidecar/internal/store"

// RefreshPreviewName pone al día, solo en la respuesta, el nombre de respaldo de la
// vista previa de un grupo cuando el contacto del último mensaje ya se conoce.
func (e *Engine) RefreshPreviewName(chat store.Chat, latest func(jid string) (store.Message, bool)) store.Chat {
	if chat.Kind != "group" || chat.Last == nil || chat.Last.FromMe || !weakName(chat.Last.SenderName) {
		return chat
	}
	message, ok := latest(chat.JID)
	if !ok || message.FromMe || message.Timestamp != chat.Last.Timestamp {
		return chat
	}
	page := []store.Message{message}
	e.RefreshSenderNames(page)
	if weakName(page[0].SenderName) {
		return chat
	}
	last := *chat.Last
	store.ApplyLastMetadata(&last, page[0], true)
	chat.Last = &last
	return chat
}
