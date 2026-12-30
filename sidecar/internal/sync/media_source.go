package sync

import "go.mau.fi/whatsmeow/proto/waE2E"

// mediaSourceDescriptor coloca los mensajes instantáneos en el campo que
// whatsmeow sabe descargar, conservando el mismo protobuf interno.
func mediaSourceDescriptor(core *waE2E.Message) *waE2E.Message {
	if core == nil {
		return nil
	}
	if image := core.GetInstantImageMessage(); image != nil {
		return &waE2E.Message{ImageMessage: image}
	}
	if video := core.GetInstantVideoMessage(); video != nil {
		return &waE2E.Message{VideoMessage: video}
	}
	return core
}
