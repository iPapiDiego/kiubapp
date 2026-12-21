package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"strings"
	"whatsapp-app/sidecar/internal/store"
)

// preview desempaqueta contenedores conocidos sin revelar contenido de vista única.
func preview(m *waE2E.Message) string {
	for depth := 0; depth < 8 && m != nil; depth++ {
		switch {
		case m.GetViewOnceMessage() != nil || m.GetViewOnceMessageV2() != nil || m.GetViewOnceMessageV2Extension() != nil:
			return "Visualización única"
		case m.GetEditedMessage() != nil:
			return "✏️ Mensaje editado"
		case m.GetEphemeralMessage() != nil:
			m = m.GetEphemeralMessage().GetMessage()
			continue
		case m.GetDocumentWithCaptionMessage() != nil:
			m = m.GetDocumentWithCaptionMessage().GetMessage()
			continue
		case m.GetDeviceSentMessage() != nil && m.GetDeviceSentMessage().GetMessage() != nil:
			m = m.GetDeviceSentMessage().GetMessage()
			continue
		}
		break
	}
	if m == nil {
		return store.UnsupportedPreview
	}
	s := m.GetConversation()
	if s == "" && m.GetExtendedTextMessage() != nil {
		s = m.GetExtendedTextMessage().GetText()
	}
	if s == "" {
		switch {
		case m.GetImageMessage() != nil:
			s = "📷 Foto"
		case m.GetVideoMessage() != nil:
			s = "📹 Video"
		case m.GetAudioMessage() != nil:
			if m.GetAudioMessage().GetPTT() {
				s = "🎤 Nota de voz"
			} else {
				s = "🎵 Audio"
			}
		case m.GetDocumentMessage() != nil:
			s = "📄 Documento"
		case m.GetStickerMessage() != nil:
			s = "Sticker"
		case m.GetContactMessage() != nil || m.GetContactsArrayMessage() != nil:
			s = "Contacto"
		case m.GetLocationMessage() != nil || m.GetLiveLocationMessage() != nil:
			s = "Ubicación"
		case m.GetPollCreationMessage() != nil || m.GetPollCreationMessageV2() != nil || m.GetPollCreationMessageV3() != nil || m.GetPollCreationMessageV4() != nil || m.GetPollCreationMessageV5() != nil || m.GetPollCreationMessageV6() != nil || m.GetPollUpdateMessage() != nil:
			s = "Encuesta"
		case m.GetEventMessage() != nil:
			s = "Evento"
		case m.GetProtocolMessage() != nil && m.GetProtocolMessage().GetType() == waE2E.ProtocolMessage_MESSAGE_EDIT:
			s = "✏️ Mensaje editado"
		case m.GetReactionMessage() != nil:
			s = "Reacción"
		default:
			s = store.UnsupportedPreview
		}
	}
	r := []rune(strings.TrimSpace(s))
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}

// isControlMessage detecta reacciones, protocolos y ediciones aunque vengan envueltos.
func isControlMessage(m *waE2E.Message) bool {
	for depth := 0; depth < 8 && m != nil; depth++ {
		if m.GetEditedMessage() != nil {
			return true
		}
		if m.GetReactionMessage() != nil || m.GetProtocolMessage() != nil {
			return true
		}
		switch {
		case m.GetEphemeralMessage() != nil:
			m = m.GetEphemeralMessage().GetMessage()
		case m.GetDocumentWithCaptionMessage() != nil:
			m = m.GetDocumentWithCaptionMessage().GetMessage()
		case m.GetDeviceSentMessage() != nil && m.GetDeviceSentMessage().GetMessage() != nil:
			m = m.GetDeviceSentMessage().GetMessage()
		case m.GetViewOnceMessage() != nil:
			m = m.GetViewOnceMessage().GetMessage()
		case m.GetViewOnceMessageV2() != nil:
			m = m.GetViewOnceMessageV2().GetMessage()
		case m.GetViewOnceMessageV2Extension() != nil:
			m = m.GetViewOnceMessageV2Extension().GetMessage()
		default:
			return false
		}
	}
	return false
}

// unwrapHistory mantiene el indicador de vista única al abrir envoltorios.
func unwrapHistory(m *waE2E.Message) (*waE2E.Message, bool) {
	once := false
	for depth := 0; depth < 8 && m != nil; depth++ {
		var next *waE2E.FutureProofMessage
		switch {
		case m.GetEphemeralMessage() != nil:
			next = m.GetEphemeralMessage()
		case m.GetDocumentWithCaptionMessage() != nil:
			next = m.GetDocumentWithCaptionMessage()
		case m.GetViewOnceMessage() != nil:
			next = m.GetViewOnceMessage()
			once = true
		case m.GetViewOnceMessageV2() != nil:
			next = m.GetViewOnceMessageV2()
			once = true
		case m.GetViewOnceMessageV2Extension() != nil:
			next = m.GetViewOnceMessageV2Extension()
			once = true
		case m.GetDeviceSentMessage() != nil && m.GetDeviceSentMessage().GetMessage() != nil:
			m = m.GetDeviceSentMessage().GetMessage()
			continue
		default:
			return m, once
		}
		m = next.GetMessage()
	}
	return m, once
}
