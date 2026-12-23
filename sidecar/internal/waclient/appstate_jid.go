package waclient

import (
	"context"

	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
)

// appStateJID devuelve el jid con el que WhatsApp indexa un chat en app state.
// La app guarda los directos por teléfono; WhatsApp usa @lid si ya envió ajustes
// con ese identificador o si la cuenta migró sus chats a LID.
func appStateJID(ctx context.Context, device *wastore.Device, chat types.JID) types.JID {
	if device == nil || device.LIDs == nil || chat.Server != types.DefaultUserServer {
		return chat
	}
	lid, err := device.LIDs.GetLIDForPN(ctx, chat)
	if err != nil || lid.IsEmpty() {
		return chat
	}
	lid = lid.ToNonAD()
	if device.LIDMigrationTimestamp > 0 {
		return lid
	}
	if device.ChatSettings != nil {
		if settings, err := device.ChatSettings.GetChatSettings(ctx, lid); err == nil && settings.Found {
			return lid
		}
	}
	return chat
}

// chatSettings lee los ajustes guardados por whatsmeow bajo el mismo jid de app state.
func chatSettings(ctx context.Context, device *wastore.Device, chat types.JID) types.LocalChatSettings {
	settings, _ := device.ChatSettings.GetChatSettings(ctx, appStateJID(ctx, device, chat))
	return settings
}
