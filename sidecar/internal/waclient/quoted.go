package waclient

import (
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

// quotedPreviewText devuelve la vista previa local de una cita; nunca queda vacía.
func quotedPreviewText(q store.Message) string {
	if preview := strings.TrimSpace(store.PreviewMessage(q)); preview != "" {
		return preview
	}
	return store.UnsupportedPreview
}

func quotedCaption(m store.Message) string {
	if m.Caption == nil {
		return ""
	}
	return strings.TrimSpace(*m.Caption)
}

// quotedInner construye el QuotedMessage protobuf según el tipo guardado.
// Si faltan datos multimedia degrada a una cita de texto con la vista previa.
func quotedInner(q store.Message, preview string) *waE2E.Message {
	fallback := &waE2E.Message{Conversation: proto.String(preview)}
	if q.Media == nil {
		if q.Text != nil {
			if text := strings.TrimSpace(*q.Text); text != "" {
				return &waE2E.Message{Conversation: proto.String(text)}
			}
		}
		if caption := quotedCaption(q); caption != "" {
			return &waE2E.Message{Conversation: proto.String(caption)}
		}
		return fallback
	}
	mime := strings.TrimSpace(q.Media.MIME)
	if mime == "" {
		return fallback
	}
	caption := quotedCaption(q)
	switch q.Kind {
	case "image":
		msg := &waE2E.ImageMessage{Mimetype: proto.String(mime)}
		if caption != "" {
			msg.Caption = proto.String(caption)
		}
		return &waE2E.Message{ImageMessage: msg}
	case "video":
		msg := &waE2E.VideoMessage{Mimetype: proto.String(mime)}
		if caption != "" {
			msg.Caption = proto.String(caption)
		}
		if q.Media.Duration > 0 {
			msg.Seconds = proto.Uint32(q.Media.Duration)
		}
		return &waE2E.Message{VideoMessage: msg}
	case "audio", "voice":
		msg := &waE2E.AudioMessage{Mimetype: proto.String(mime)}
		if q.Kind == "voice" {
			msg.PTT = proto.Bool(true)
		}
		if q.Media.Duration > 0 {
			msg.Seconds = proto.Uint32(q.Media.Duration)
		}
		return &waE2E.Message{AudioMessage: msg}
	case "document":
		name := strings.TrimSpace(q.Media.FileName)
		if name == "" {
			return fallback
		}
		msg := &waE2E.DocumentMessage{
			Mimetype: proto.String(mime),
			FileName: proto.String(name),
		}
		if caption != "" {
			msg.Caption = proto.String(caption)
		}
		return &waE2E.Message{DocumentMessage: msg}
	case "sticker":
		return &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Mimetype: proto.String(mime)}}
	}
	return fallback
}

// buildQuotedContext arma el ContextInfo saliente y la cita local del mensaje citado.
func buildQuotedContext(q store.Message) (*waE2E.ContextInfo, *store.Quoted) {
	preview := quotedPreviewText(q)
	ctx := &waE2E.ContextInfo{
		StanzaID:      proto.String(q.ID),
		Participant:   proto.String(q.SenderJID),
		QuotedMessage: quotedInner(q, preview),
	}
	return ctx, &store.Quoted{ID: q.ID, SenderName: q.SenderName, Preview: preview}
}

// missingQuotedContext degrada una cita cuyo original no está en el store
// para no bloquear nunca el envío.
func missingQuotedContext(id string) (*waE2E.ContextInfo, *store.Quoted) {
	preview := store.StalePreview
	ctx := &waE2E.ContextInfo{
		StanzaID:      proto.String(id),
		QuotedMessage: &waE2E.Message{Conversation: proto.String(preview)},
	}
	return ctx, &store.Quoted{ID: id, SenderName: "Contacto sin nombre", Preview: preview}
}

// loadQuotedContext busca el mensaje citado y degrada sin error si ya no está.
func (c *Client) loadQuotedContext(chat, id string) (*waE2E.ContextInfo, *store.Quoted) {
	if q, err := c.chats.GetMessage(chat, id); err == nil {
		return buildQuotedContext(q)
	}
	return missingQuotedContext(id)
}

// attachQuotedContext coloca el ContextInfo en el cuerpo saliente correspondiente.
func attachQuotedContext(body *waE2E.Message, ctx *waE2E.ContextInfo) bool {
	if body == nil || ctx == nil {
		return false
	}
	switch {
	case body.ExtendedTextMessage != nil:
		body.ExtendedTextMessage.ContextInfo = ctx
	case body.ImageMessage != nil:
		body.ImageMessage.ContextInfo = ctx
	case body.VideoMessage != nil:
		body.VideoMessage.ContextInfo = ctx
	case body.AudioMessage != nil:
		body.AudioMessage.ContextInfo = ctx
	case body.DocumentMessage != nil:
		body.DocumentMessage.ContextInfo = ctx
	case body.StickerMessage != nil:
		body.StickerMessage.ContextInfo = ctx
	default:
		return false
	}
	return true
}
